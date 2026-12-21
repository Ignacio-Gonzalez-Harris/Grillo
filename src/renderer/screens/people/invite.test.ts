// Inviting over the real GitHub store and its made-up GitHub, which answers in the words `gh` prints.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRepoStore } from '../../../main/store/github/repo';
import { createFakeGithub } from '../../../main/store/github/repo/fake-github';
import { createMemorySettings } from '../../../main/store/memory/settings';
import type { Store } from '../../../main/store/store';
import { invitePeople, typedNames, type InviteAnswer } from './invite';
import { readMembers } from './read';

// Made-up projects, accounts and members only.
const PROJECT = 'example-org/demo';
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function setup(permission: 'admin' | 'write' = 'admin') {
  const root = await mkdtemp(join(tmpdir(), 'grillo-people-'));
  roots.push(root);
  const github = createFakeGithub();
  for (const [login, name] of [['ben-o', 'Ben Example'], ['raj-p', 'Raj Example'], ['mei-t', 'Mei Example']]) {
    github.users.set(login, { login, name, email: null });
  }
  const repository = github.addRepository(PROJECT, {
    permission,
    files: {
      '.grillo/members.json': JSON.stringify([
        { login: 'ada-example', role: 'product', domains: ['product'] },
        { login: 'ben-o', role: 'developer', domains: ['engineering'] },
      ]),
      '.grillo/structure.json': JSON.stringify({ sections: [{ name: 'Problem', note: 'What goes wrong today' }] }),
    },
  });
  const store = createRepoStore({ gh: github.gh, git: github.git, settings: createMemorySettings(), folderRoot: root }) as Store;
  const members = await readMembers(store, PROJECT);
  const invite = (text: string) => invitePeople(store, PROJECT, typedNames(text), members);
  return { github, repository, store, invite, invitees: () => repository.invitations.map(({ invitee }) => invitee) };
}

function done(answer: InviteAnswer): Extract<InviteAnswer, { kind: 'done' }> {
  if (answer.kind !== 'done') throw new Error(`Not invited: ${answer.reason}`);
  return answer;
}
const loginsOf = (members: { login: string }[]) => members.map(({ login }) => login);

describe('the names as typed', () => {
  it.each<[string, string[]]>([
    ['raj-p, ben-o', ['raj-p', 'ben-o']],
    [' , raj-p,, ', ['raj-p']],
    ['Raj Example', ['Raj Example']],
    ['', []],
  ])('%j', (text, names) => {
    expect(typedNames(text)).toEqual(names);
  });
});

describe('inviting people', () => {
  it('invites who is new, once, and takes who is in the project already as fine', async () => {
    const { invite, invitees } = await setup();

    const answer = done(await invite('raj-p, BEN-O, @Raj-P'));

    expect(answer.invited).toMatchObject([{ login: 'raj-p', name: 'Raj Example', status: 'invited' }]);
    expect(loginsOf(answer.already)).toEqual(['ben-o']);
    expect(answer.failure).toBeNull();
    expect(invitees()).toEqual(['raj-p']);
  });

  it('invites nobody when one of the names belongs to nobody', async () => {
    const { invite, invitees } = await setup();

    expect(await invite('raj-p, no-such-a, no-such-b, no-such-a')).toEqual({
      kind: 'names',
      reason: 'No person’s GitHub account is called no-such-a or no-such-b, so nobody was invited. Correct the names, or ask the people for them.',
    });
    expect(invitees()).toEqual([]);
  });

  it('says beside the field when too many names were typed at once', async () => {
    const { invite, invitees } = await setup();

    const answer = await invite(Array.from({ length: 21 }, (_, index) => `name-${index}`).join(','));

    expect(answer).toEqual({ kind: 'names', reason: 'At most 20 GitHub names can be checked at once. Nobody was invited.' });
    expect(invitees()).toEqual([]);
  });

  it('takes someone who came in after the page was read as in the project already', async () => {
    const { invite, store, invitees } = await setup();
    await store.addMember(PROJECT, { login: 'raj-p', role: '', domains: [] });

    const answer = done(await invite('raj-p, mei-t'));

    expect(loginsOf(answer.already)).toEqual(['raj-p']);
    expect(loginsOf(answer.invited)).toEqual(['mei-t']);
    expect(loginsOf(answer.members ?? [])).toEqual(['ada-example', 'ben-o', 'raj-p']);
    expect(invitees()).toEqual(['raj-p', 'mei-t']);
  });

  it('keeps who was invited when GitHub refuses the next one, names who is left, and takes a member after them as fine', async () => {
    const { invite, github, invitees } = await setup();
    github.refuse('collaborators/mei-t', 'gh: Forbidden (HTTP 403)');

    const answer = done(await invite('raj-p, mei-t, ben-o'));

    expect(loginsOf(answer.invited)).toEqual(['raj-p']);
    expect(loginsOf(answer.already)).toEqual(['ben-o']);
    expect(answer.failure).toMatchObject({ names: ['mei-t'], happened: 'Grillo could not finish inviting Mei Example.', forbidden: true });
    expect(answer.failure?.problem).toContain('GitHub refused to invite mei-t');
    expect(invitees()).toEqual(['raj-p']);
  });

  it('says the names could not be checked when GitHub does not answer', async () => {
    const { invite, github, invitees } = await setup();
    github.refuse('users/raj-p', 'error connecting to api.github.com');

    const answer = done(await invite('raj-p, mei-t'));

    expect(answer.failure).toMatchObject({
      names: ['raj-p', 'mei-t'],
      happened: 'Grillo could not check these names on GitHub, so nobody was invited.',
      forbidden: false,
    });
    expect(answer.failure?.problem).toContain('error connecting to api.github.com');
    expect(invitees()).toEqual([]);
  });

  it('is refused as not allowed to someone who may change the project but not manage it', async () => {
    const { invite, invitees } = await setup('write');

    expect(done(await invite('raj-p')).failure).toMatchObject({ names: ['raj-p'], forbidden: true });
    expect(invitees()).toEqual([]);
  });

  it.each([{ answer: null }, { answer: [] }, { answer: [null] }, { answer: [{ asked: 'raj-p' }] }, { answer: [{ asked: 'raj-p', account: { login: '' } }] }])(
    'invites nobody on an answer about the names it cannot read: $answer',
    async ({ answer: unreadable }) => {
      const { store, invitees } = await setup();
      const broken = { ...store, checkAccounts: async () => unreadable } as unknown as Store;

      const answer = done(await invitePeople(broken, PROJECT, ['raj-p'], []));

      expect(answer.failure?.names).toEqual(['raj-p']);
      expect(invitees()).toEqual([]);
    },
  );
});
