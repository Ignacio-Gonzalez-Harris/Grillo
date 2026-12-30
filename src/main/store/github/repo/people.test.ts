import { describe, expect, it, vi } from 'vitest';
import { createGh } from '../../gh';
import { createMemorySettings } from '../../memory/settings';
import { StoreError } from '../../store';
import { createRepoStore } from '.';
import { createFakeGithub } from './fake-github';

const ORGANISATION = 'example-org';
const isMembersQuestion = (call: string): boolean => call.includes('api graphql');
/** A search that found nobody, and was not cut short. */
const NOBODY = { people: [], searchedAll: true };

/** The store on a made-up GitHub; `person` gives someone an account, and membership of `organisation` when one is named. */
function setup() {
  const github = createFakeGithub();
  const settings = createMemorySettings();
  const store = createRepoStore({ gh: github.gh, git: github.git, settings, folderRoot: 'no-folder-is-opened' });
  github.organisations.push('other-org');
  github.members.set(ORGANISATION, []);
  github.members.set('other-org', []);
  const person = (login: string, name: string | null, organisation: string | null = ORGANISATION): void => {
    github.users.set(login, { login, name, email: null });
    if (organisation !== null) github.members.get(organisation)!.push(login);
  };
  return { github, settings, store, person };
}

const page = (nodes: unknown, pageInfo: unknown = { hasNextPage: false, endCursor: null }) => ({ data: { organization: { membersWithRole: { pageInfo, nodes } } } });

/** A store whose `gh` answers every question with `answer`, and notes what was asked and sent. */
function storeAnswering(answer: (asked: number) => unknown) {
  const asked: { call: string; input: string | undefined }[] = [];
  const gh = createGh(async (_command, args, options) => {
    asked.push({ call: args.join(' '), input: options?.input });
    return { exitCode: 0, stdout: JSON.stringify(answer(asked.length)), stderr: '' };
  });
  return { store: createRepoStore({ gh, settings: createMemorySettings(), folderRoot: 'no-folder-is-opened' }), asked };
}

/** A store whose `gh` fails every question with `stderr`. */
function storeFailing(stderr: string) {
  const asked: string[] = [];
  const gh = createGh(async (_command, args) => {
    asked.push(args.join(' '));
    return { exitCode: 1, stdout: '', stderr };
  });
  return { store: createRepoStore({ gh, settings: createMemorySettings(), folderRoot: 'no-folder-is-opened' }), asked };
}

async function refusal(promise: Promise<unknown>): Promise<StoreError> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(StoreError);
  return error as StoreError;
}

describe('GitHub repository backend: finding people of an organisation', () => {
  it('finds the members of the given organisation whose real name or GitHub name holds the typed text, with their real names, by name', async () => {
    const { store, person } = setup();
    person('ben-example', 'Ben Example');
    person('zed-example', 'Benedict Zed');
    person('benny-example', null);
    person('cleo-example', 'Cleo Example');
    person('ben-elsewhere-example', 'Ben Elsewhere', 'other-org');
    person('ben-outside-example', 'Ben Outside', null);

    await expect(store.findPeople(ORGANISATION, 'ben')).resolves.toEqual({
      people: [
        { login: 'ben-example', name: 'Ben Example' },
        { login: 'zed-example', name: 'Benedict Zed' },
        { login: 'benny-example', name: null },
      ],
      searchedAll: true,
    });
    await expect(store.findPeople('other-org', 'ben')).resolves.toEqual({ people: [{ login: 'ben-elsewhere-example', name: 'Ben Elsewhere' }], searchedAll: true });
  });

  it.each([[''], ['b'], [' b '], ['b-'], ['--'], ['   '], ['\u200Bb\u200B']])('finds nobody for fewer than two letters (%j), and asks GitHub nothing', async (text) => {
    const { store, github, person } = setup();
    person('ben-example', 'Ben Example');
    person('b-example', 'B');

    await expect(store.findPeople(ORGANISATION, text)).resolves.toEqual(NOBODY);
    expect(github.calls).toEqual([]);
  });

  it.each<[string, string[]]>([
    ['BEN EX', ['ben-example']],
    ['  ben   ex  ', ['ben-example']],
    ['n-exam', ['ben-example']],
    ['Bén', ['ben-example', 'jose-example']],
    ['jose be', ['jose-example']],
  ])('matches without regard to capitals, accents and the spaces around: %j', async (text, logins) => {
    const { store, person } = setup();
    person('ben-example', 'Ben Example');
    person('jose-example', 'José Bénard');

    expect((await store.findPeople(ORGANISATION, text)).people.map(({ login }) => login)).toEqual(logins);
  });

  it('hands back ten people at most, and stops asking once it has them', async () => {
    const { store, github, person } = setup();
    for (let index = 0; index < 250; index += 1) person(`member-${String(index).padStart(3, '0')}-example`, `Member ${index}`);

    const found = await store.findPeople(ORGANISATION, 'member');

    expect(found.people).toHaveLength(10);
    // The list is full: the members left unread could add nobody to it.
    expect(found.searchedAll).toBe(true);
    expect(github.calls.filter(isMembersQuestion)).toHaveLength(1);
  });

  it('asks GitHub five times at most, so it looks through the first 500 members and no further', async () => {
    const { store, github, person } = setup();
    for (let index = 0; index < 700; index += 1) person(`member-${String(index).padStart(3, '0')}-example`, `Member ${index}`);

    await expect(store.findPeople(ORGANISATION, 'member-499')).resolves.toMatchObject({ people: [{ login: 'member-499-example' }] });
    await expect(store.findPeople(ORGANISATION, 'member-500')).resolves.toEqual({ people: [], searchedAll: false });
    expect(github.calls).toHaveLength(10);
  });

  it.each<[string, number, string, string[], boolean]>([
    ['of 600 members, whose match sits past member 500, says it was cut short', 600, 'member-550', [], false],
    ['of 600 members, with a match among the first 500, still says it was cut short', 600, 'member-120', ['member-120-example'], false],
    ['of exactly 500 members says it read every one', 500, 'member-550', [], true],
    ['of 250 members says it read every one', 250, 'member-120', ['member-120-example'], true],
  ])('a search in an organisation %s', async (_case, count, wanted, logins, searchedAll) => {
    const { store, person } = setup();
    for (let index = 0; index < count; index += 1) person(`member-${String(index).padStart(3, '0')}-example`, `Member ${index}`);

    const found = await store.findPeople(ORGANISATION, wanted);

    expect(found).toEqual({ people: logins.map((login) => expect.objectContaining({ login })), searchedAll });
  });

  it('never ends on a cursor that goes round in circles: five questions, then it stops', async () => {
    const { store, asked } = storeAnswering(() => page([{ login: 'cleo-example', name: 'Cleo Example' }], { hasNextPage: true, endCursor: 'same' }));

    await expect(store.findPeople(ORGANISATION, 'ben')).resolves.toEqual({ people: [], searchedAll: false });
    expect(asked).toHaveLength(5);
  });

  it('sends the organisation and the cursor as values beside the question, never the typed text, and names the host', async () => {
    const { store, asked } = storeAnswering((count) => page([], { hasNextPage: count === 1, endCursor: 'cursor"} injected' }));

    await store.findPeople(ORGANISATION, 'ben example');

    expect(asked.map(({ call }) => call)).toEqual(['api graphql --hostname github.com --input -', 'api graphql --hostname github.com --input -']);
    const questions = asked.map(({ input }) => JSON.parse(input ?? '') as { query: string; variables: unknown });
    expect(questions.map(({ variables }) => variables)).toEqual([
      { organisation: ORGANISATION, after: null },
      { organisation: ORGANISATION, after: 'cursor"} injected' },
    ]);
    expect(questions[0].query).toBe(questions[1].query);
    expect(asked.every(({ call, input }) => !`${call} ${input}`.toLowerCase().includes('ben'))).toBe(true);
  });

  it('saves nothing and opens no project folder: only GitHub is asked', async () => {
    const { store, github, settings, person } = setup();
    person('ben-example', 'Ben Example');
    const writes = vi.spyOn(settings, 'set');

    await store.findPeople(ORGANISATION, 'ben');

    expect(writes).not.toHaveBeenCalled();
    expect(github.calls).toEqual(['gh api graphql --hostname github.com --input -']);
  });

  it.each([
    ['an account that is no organisation, such as the member\'s own', "gh: Could not resolve to an Organization with the login of 'ada-example'."],
    ["an organisation that wants its own sign-in", 'gh: Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization.'],
    ['a token that may not read it', 'gh: Resource not accessible by personal access token'],
  ])("finds nobody when GitHub will not read the organisation, in GitHub's words for %s", async (_case, stderr) => {
    const { store, asked } = storeFailing(stderr);

    await expect(store.findPeople(ORGANISATION, 'ben')).resolves.toEqual(NOBODY);
    expect(asked).toHaveLength(1);
  });

  it('finds nobody in an account of the made-up GitHub that is no organisation', async () => {
    const { store } = setup();

    await expect(store.findPeople('ada-example', 'ada')).resolves.toEqual(NOBODY);
  });

  it.each([
    ['a connection that failed', 'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com'],
    ['a GitHub server that failed', 'gh: Bad Gateway (HTTP 502)'],
    ['a GitHub server that failed with an answer gh cannot read', 'gh: HTTP 502'],
    ['a spent rate limit, which GitHub answers as a success with an error in it', 'gh: API rate limit exceeded for user ID 1.'],
    ['a refusal in words Grillo does not know', 'gh: Something went wrong while executing your query.'],
  ])('refuses the search after %s, asking once and never again', async (_case, stderr) => {
    const { store, asked } = storeFailing(stderr);

    expect((await refusal(store.findPeople(ORGANISATION, 'ben'))).kind).toBe('backend');
    expect(asked).toHaveLength(1);
  });

  it('leaves out every row that is no person with a GitHub name, lists a person once, and passes a company-managed name on', async () => {
    const { store } = storeAnswering(() =>
      page([
        null,
        'ben-example',
        42,
        [],
        {},
        { login: null, name: 'Ben Null' },
        { login: 7, name: 'Ben Seven' },
        { login: '', name: 'Ben Empty' },
        { login: 'ben example', name: 'Ben Space' },
        { login: 'ben\nexample', name: 'Ben Line' },
        { login: 'ben:example', name: 'Ben Colon' },
        { login: 'ben#example', name: 'Ben Hash' },
        { login: 'ben=example', name: 'Ben Equals' },
        { login: '[ben-example]', name: 'Ben Bracket' },
        { login: '../ben-example', name: 'Ben Path' },
        { login: 'ben-example/x', name: 'Ben Slash' },
        { login: '<b>ben</b>', name: 'Ben Markup' },
        { login: 'b'.repeat(40), name: 'Ben Long' },
        { login: 'ben-example', name: 'Ben Example' },
        { login: 'BEN-example', name: 'Ben Again' },
        { login: 'ben_acme', name: 'Ben Managed' },
      ]),
    );

    await expect(store.findPeople(ORGANISATION, 'ben')).resolves.toEqual({
      people: [
        { login: 'ben-example', name: 'Ben Example' },
        { login: 'ben_acme', name: 'Ben Managed' },
      ],
      searchedAll: true,
    });
  });

  it.each<[string, unknown, string | null]>([
    ['no real name', null, null],
    ['a real name that is a number', 42, null],
    ['a real name that is an object', { first: 'Ben' }, null],
    ['a real name over several lines', 'Ben\nExample\r\n\tthe second', 'Ben Example the second'],
    ['a real name holding characters that cannot be seen', '\u200BBen\u0007 \u202EExample\uFEFF', 'Ben Example'],
    ['a real name written as markup', '<script>alert(1)</script> **Ben**', '<script>alert(1)</script> **Ben**'],
    ['a real name far too long', 'Ben '.repeat(500), 'Ben '.repeat(25).trim()],
  ])('passes a real name on as one plain line of 100 characters at most: %s', async (_case, name, expected) => {
    const { store } = storeAnswering(() => page([{ login: 'ben-example', name }]));

    await expect(store.findPeople(ORGANISATION, 'ben-example')).resolves.toEqual({ people: [{ login: 'ben-example', name: expected }], searchedAll: true });
  });

  it.each([
    ['an answer that is no object', ['nope']],
    ['an answer with no data', { message: 'nope' }],
    ['null data', { data: null }],
    ['members that are no object', { data: { organization: { membersWithRole: 'everyone' } } }],
    ['people that are no list', page({ login: 'ben-example' })],
    ['no word on further pages', page([], null)],
    ['a further page that is neither yes nor no', page([], { hasNextPage: 'yes', endCursor: 'c' })],
    ['a further page with no cursor to it', page([], { hasNextPage: true, endCursor: null })],
    ['a cursor that is not text', page([], { hasNextPage: true, endCursor: 100 })],
  ])('refuses %s as unexpected output, the one error the store gives for it', async (_case, answer) => {
    const { store } = storeAnswering(() => answer);

    expect(await refusal(store.findPeople(ORGANISATION, 'ben'))).toMatchObject({ kind: 'backend', reason: 'invalid-output' });
  });

  it('finds nobody when GitHub answers that it knows no such organisation without an error', async () => {
    const { store } = storeAnswering(() => ({ data: { organization: null } }));

    await expect(store.findPeople(ORGANISATION, 'ben')).resolves.toEqual(NOBODY);
  });

  it.each<[string, unknown, unknown]>([
    ['an organisation that is a path', 'example-org/people', 'ben'],
    ['an organisation that climbs out', '../orgs', 'ben'],
    ['an organisation that is a question', 'example-org"){id}', 'ben'],
    ['no organisation', undefined, 'ben'],
    ['a text that is a number', ORGANISATION, 42],
    ['a text that is a list', ORGANISATION, ['ben']],
    ['no text', ORGANISATION, undefined],
  ])('refuses %s as invalid before asking GitHub', async (_case, organisation, text) => {
    const { store, github } = setup();

    expect((await refusal(store.findPeople(organisation as string, text as string))).kind).toBe('invalid');
    expect(github.calls).toEqual([]);
  });

  it('finds nobody for a text longer than any name, and asks GitHub nothing', async () => {
    const { store, github } = setup();

    await expect(store.findPeople(ORGANISATION, 'ben'.repeat(40))).resolves.toEqual(NOBODY);
    expect(github.calls).toEqual([]);
  });

  it('finds nobody for a text of millions of characters that each grow when taken apart, without taking it apart', async () => {
    const { store, github } = setup();

    await expect(store.findPeople(ORGANISATION, '\uFDFA'.repeat(30_000_000))).resolves.toEqual(NOBODY);
    expect(github.calls).toEqual([]);
  });
});

describe('GitHub repository backend: checking GitHub names typed in full', () => {
  it('tells a known account from an unknown one, for several names in one call, each with the real name and the spelling GitHub has', async () => {
    const { store, github, person } = setup();
    person('ben-example', 'Ben Example', null);
    person('cleo-example', null, null);

    await expect(store.checkAccounts(['ben-example', 'nobody-example', ' CLEO-example ', '@ben-example', 'ben-example'])).resolves.toEqual([
      { asked: 'ben-example', account: { login: 'ben-example', name: 'Ben Example' } },
      { asked: 'nobody-example', account: null },
      { asked: 'CLEO-example', account: { login: 'cleo-example', name: null } },
      { asked: '@ben-example', account: { login: 'ben-example', name: 'Ben Example' } },
      { asked: 'ben-example', account: { login: 'ben-example', name: 'Ben Example' } },
    ]);
    expect(github.calls).toEqual([
      'gh api users/ben-example --hostname github.com',
      'gh api users/nobody-example --hostname github.com',
      'gh api users/CLEO-example --hostname github.com',
    ]);
  });

  it('says "no such account" of an organisation: it is no person to invite', async () => {
    const { store } = setup();

    await expect(store.checkAccounts([ORGANISATION])).resolves.toEqual([{ asked: ORGANISATION, account: null }]);
  });

  it.each([
    [''],
    ['ben example'],
    ['ben\nexample'],
    ['ben\r\nexample'],
    ['../user'],
    ['ben-example/repos'],
    ['ben-example?per_page=1'],
    ['ben=example'],
    ['ben:example'],
    ['ben#example'],
    ['ben[example]'],
    ['(ben-example)'],
    ['<b>ben</b>'],
    ['{owner}'],
    ['-ben'],
    ['b'.repeat(40)],
    ['@'],
    ['@@ben-example'],
  ])(
    'says "no such account" of %j, which can be no GitHub name, without asking GitHub',
    async (name) => {
      const { store, github } = setup();

      await expect(store.checkAccounts([name])).resolves.toEqual([{ asked: name.trim(), account: null }]);
      expect(github.calls).toEqual([]);
    },
  );

  it.each([
    ['before the real name', true],
    ['after the real name', false],
  ])('never takes a name written with a look-alike letter (the Kelvin sign for a k) for the account it reads like, typed %s', async (_case, lookAlikeFirst) => {
    const { store, github, person } = setup();
    person('kate-example', 'Kate Example', null);
    const real = { asked: 'kate-example', account: { login: 'kate-example', name: 'Kate Example' } };
    const lookAlike = { asked: '\u212Aate-example', account: null };
    const answers = lookAlikeFirst ? [lookAlike, real] : [real, lookAlike];

    await expect(store.checkAccounts(answers.map(({ asked }) => asked))).resolves.toEqual(answers);
    expect(github.calls).toEqual(['gh api users/kate-example --hostname github.com']);
  });

  it('passes on the account behind a company-managed name, which holds an underscore', async () => {
    const { store, person } = setup();
    person('ben_acme', 'Ben Managed', null);

    await expect(store.checkAccounts(['ben_acme'])).resolves.toEqual([{ asked: 'ben_acme', account: { login: 'ben_acme', name: 'Ben Managed' } }]);
  });

  it.each<[string, unknown]>([
    ['no list', undefined],
    ['one name instead of a list', 'ben-example'],
    ['a list holding something that is not text', ['ben-example', 42]],
    ['a list holding nothing where a name should be', ['ben-example', null]],
    ['more than twenty names', Array.from({ length: 21 }, (_, index) => `person-${index}-example`)],
  ])('refuses %s as invalid before asking GitHub', async (_case, names) => {
    const { store, github } = setup();

    expect((await refusal(store.checkAccounts(names as string[]))).kind).toBe('invalid');
    expect(github.calls).toEqual([]);
  });

  it('asks GitHub once per name, twenty times at most, and saves nothing', async () => {
    const { store, github, settings } = setup();
    const names = Array.from({ length: 20 }, (_, index) => `person-${index}-example`);
    const writes = vi.spyOn(settings, 'set');

    await expect(store.checkAccounts(names)).resolves.toHaveLength(20);

    expect(github.calls).toHaveLength(20);
    expect(github.calls.every((call) => call.startsWith('gh api users/') && call.endsWith('--hostname github.com'))).toBe(true);
    expect(writes).not.toHaveBeenCalled();
  });

  it.each([
    ['a GitHub server that failed with an answer gh cannot read', 'gh: HTTP 502'],
    ['a spent rate limit', 'gh: API rate limit exceeded for user ID 1. (HTTP 403)'],
    ['a connection that failed', 'error connecting to api.github.com'],
  ])('refuses the whole check after %s, never calling a name unknown, and asks nothing more', async (_case, stderr) => {
    const { store, asked } = storeFailing(stderr);

    expect((await refusal(store.checkAccounts(['ben-example', 'cleo-example', 'nobody-example']))).kind).toBe('backend');
    expect(asked).toHaveLength(1);
  });

  it.each([
    ['is not an object', 'ben-example'],
    ['is null', null],
    ['says of what kind it is in no words', { login: 'ben-example', name: 'Ben Example' }],
    ['is of another account than the one asked for', { login: 'someone-else-example', name: 'Ben Example', type: 'User' }],
    ['has a GitHub name that is not text', { login: 42, name: 'Ben Example', type: 'User' }],
  ])('refuses the check when the answer about an account %s', async (_case, answer) => {
    const { store } = storeAnswering(() => answer);

    expect(await refusal(store.checkAccounts(['ben-example']))).toMatchObject({ kind: 'backend', reason: 'invalid-output' });
  });

  it.each<[string, unknown, string | null]>([
    ['a real name that is a number', 42, null],
    ['a real name over several lines, with characters that cannot be seen', '\u202EBen\nExample\u200B', 'Ben Example'],
    ['a real name written as markup', '<a href="javascript:alert(1)">Ben</a>', '<a href="javascript:alert(1)">Ben</a>'],
    ['a real name far too long', 'B'.repeat(5000), 'B'.repeat(100)],
  ])('passes the real name on as one plain line of 100 characters at most: %s', async (_case, name, expected) => {
    const { store } = storeAnswering(() => ({ login: 'ben-example', name, type: 'User' }));

    await expect(store.checkAccounts(['ben-example'])).resolves.toEqual([{ asked: 'ben-example', account: { login: 'ben-example', name: expected } }]);
  });
});
