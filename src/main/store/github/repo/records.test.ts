import { describe, expect, it } from 'vitest';
import { StoreError } from '../../store';
import type { GrillingSession, PrdVersion, Score, Source } from '../../types';
import {
  formatMembers,
  formatPrdVersion,
  formatProjectName,
  formatScore,
  formatSession,
  formatSource,
  formatSorting,
  formatStructure,
  lastSortingIn,
  parseMembers,
  parseSorting,
  parsePrdVersion,
  parseProjectName,
  parseScore,
  parseSession,
  parseSource,
  parseStructure,
  type MemberLine,
} from './records';

const FILE = '.grillo/example';

/** A members file as this version writes it (docs/store-layout.md): the creator, then a member invited and not yet joined. */
const MEMBERS_WITH_DATES = JSON.stringify([
  { login: 'ada-example', role: 'developer', domains: ['platform'], joinedAt: '2026-10-24T09:15:00.000Z' },
  { login: 'ben-example', role: 'product', domains: [], invitedAt: '2026-10-24T09:20:00.000Z', invitedBy: 'ada-example' },
]);

/** The two lines of version 2, as a member asking for it leaves them. */
const PAIR_OF_V2 = '[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v2:reason: asked)';
/** GitHub's own limit on a login. */
const LONGEST_LOGIN = 39;

/**
 * A PRD version file that says why it was written and who asked (docs/store-layout.md): two Markdown comment lines
 * after the header's empty line, each naming the version, where a Grillo that knows nothing of them reads them as part
 * of the body.
 */
const VERSION_WITH_WHY = [
  'version: 2',
  'date: 2026-10-26T15:00:00.000Z',
  '',
  '[//]: # (grillo:v2:asked-by: ada-example)',
  '[//]: # (grillo:v2:reason: asked)',
  '',
  '# Elm Street tool share',
  '',
  '## Flows',
  '',
  '- A member borrows at the shed with their garden key card. [S2, Q2.1]',
  '',
  '<!-- grillo:appendix -->',
  '# Audit appendix',
].join('\n');

/** A source file that says who recorded it (docs/store-layout.md): a line after the header, then the text. */
const SOURCE_WITH_RECORDER = [
  'kind: own-time-answer',
  'who: Ben Example, product',
  'when: 2026-10-24T09:10:00.000Z',
  'where: Grillo, own-time chat on ticket #2',
  '',
  '[//]: # (grillo:recorded-by: ada-example)',
  '',
  'Members borrow at the shed with their garden key card.',
].join('\n');

function refusal(read: () => unknown): StoreError {
  try {
    read();
  } catch (error) {
    expect(error).toBeInstanceOf(StoreError);
    return error as StoreError;
  }
  throw new Error('expected the read to be refused');
}

describe('Grillo folder records', () => {
  // First run against the reader as it stood before the dates (it read login, role and domains, and passed): an older
  // Grillo keeps reading a members file a newer one wrote.
  it('reads a members file that carries the dates, under the field names docs/store-layout.md gives', () => {
    const lines = parseMembers(MEMBERS_WITH_DATES, FILE);

    expect(lines).toEqual([
      { login: 'ada-example', role: 'developer', domains: ['platform'], invitedAt: null, invitedBy: null, joinedAt: '2026-10-24T09:15:00.000Z' },
      { login: 'ben-example', role: 'product', domains: [], invitedAt: '2026-10-24T09:20:00.000Z', invitedBy: 'ada-example', joinedAt: null },
    ]);
  });

  it('round-trips every record through its file format, as docs/store-layout.md shows it', () => {
    const members: MemberLine[] = [
      { login: 'ada-example', role: 'developer', domains: ['platform'], invitedAt: null, invitedBy: null, joinedAt: '2026-10-24T09:15:00.000Z' },
      { login: 'ben-example', role: 'product', domains: [], invitedAt: '2026-10-24T09:20:00.000Z', invitedBy: 'ada-example', joinedAt: null },
      { login: 'cy-example', role: '', domains: [], invitedAt: '2026-10-24T09:21:00.000Z', invitedBy: 'ada-example', joinedAt: '2026-10-25T08:00:00.000Z' },
    ];
    const structure = { sections: [{ name: 'Problem', note: 'What goes wrong today' }] };
    const source: Source = {
      code: 'S2',
      kind: 'pasted-text',
      who: 'Ben Example, product',
      when: '2026-10-23T10:00:00.000Z',
      where: 'email to Ada',
      text: 'First line.\n\nA paragraph after an empty line.',
    };
    const session: GrillingSession = {
      id: '2026-10-24-091500',
      date: '2026-10-24T09:15:00.000Z',
      present: ['ada-example', 'ben-example'],
      consent: { by: 'ada-example', at: '2026-10-24T09:16:00.000Z' },
      transcript: 'The transcript, as spoken.',
    };
    const version: PrdVersion = {
      number: 2,
      date: '2026-10-24T11:00:00.000Z',
      body: '# The PRD body\n\nWith [S1, Q12.1] codes.\n',
      appendix: '# Audit appendix\n',
      score: null,
    };
    const score: Score = {
      overall: 6.5,
      criteria: [{ name: 'Clear', mark: 7, comment: 'Mostly plain words' }],
      sections: [{ name: 'Problem', mark: 6, comment: 'Outcomes are vague' }],
    };

    expect(parseMembers(formatMembers(members), FILE)).toEqual(members);
    expect(parseProjectName(formatProjectName('Clinic booking app'), FILE)).toBe('Clinic booking app');
    expect(JSON.parse(formatProjectName('Clinic booking app'))).toEqual({ name: 'Clinic booking app' });
    expect(parseStructure(formatStructure(structure), FILE)).toEqual(structure);
    expect(parseSource(formatSource(source), 'S2', FILE)).toEqual(source);
    expect(parseSession(formatSession(session), session.id, FILE)).toEqual(session);
    expect(parsePrdVersion(formatPrdVersion(version), FILE)).toEqual(version);
    expect(parseScore(formatScore(score), FILE)).toEqual(score);
    expect(formatSource(source)).toBe(
      'kind: pasted-text\nwho: Ben Example, product\nwhen: 2026-10-23T10:00:00.000Z\nwhere: email to Ada\n\n' + source.text,
    );
  });

  // First run against the reader as it stood before who recorded a source (it read the four header lines and kept the
  // rest as text, and passed): an older Grillo keeps reading a source file a newer one wrote.
  it('reads a source file that says who recorded it without an error, the four header lines as before', () => {
    const source = parseSource(SOURCE_WITH_RECORDER, 'S3', FILE);

    expect(source).toMatchObject({ code: 'S3', kind: 'own-time-answer', who: 'Ben Example, product', when: '2026-10-24T09:10:00.000Z', where: 'Grillo, own-time chat on ticket #2' });
  });

  it('reads a members file written before the dates as lines with no dates, and writes it back with nothing added', () => {
    const before = [{ login: 'ada-example', role: 'developer', domains: ['platform'] }];

    const lines = parseMembers(JSON.stringify(before), FILE);

    expect(lines).toEqual([{ ...before[0], invitedAt: null, invitedBy: null, joinedAt: null }]);
    expect(JSON.parse(formatMembers(lines))).toEqual(before);
  });

  it('reads a date written as null like a date left out', () => {
    const line = { login: 'ada-example', role: '', domains: [], invitedAt: null, invitedBy: null, joinedAt: null };

    expect(parseMembers(JSON.stringify([line]), FILE)).toEqual([line]);
  });

  it('writes a line break inside a header value as a space, and an empty list or consent as an empty value', () => {
    const empty: GrillingSession = { id: '2026-10-24-091500', date: '2026-10-24T09:15:00.000Z', present: [], consent: null, transcript: '' };
    const text = formatSession(empty);
    const source = formatSource({ code: 'S1', kind: 'meeting', who: 'Ben\r\nExample', when: 'x', where: 'call', text: 't' });

    expect(text).toBe('date: 2026-10-24T09:15:00.000Z\npresent:\nconsent-by:\nconsent-at:\n\n');
    expect(parseSession(text, empty.id, FILE)).toEqual(empty);
    expect(source.split('\n')[1]).toBe('who: Ben Example');
  });

  it('reads files checked out with Windows line endings', () => {
    const source = parseSource('kind: meeting\r\nwho: Ben\r\nwhen: w\r\nwhere: call\r\n\r\nLine one\r\nLine two', 'S1', FILE);

    expect(source).toMatchObject({ who: 'Ben', text: 'Line one\nLine two' });
  });

  it('splits a PRD version at the first appendix marker line; a file without one has an empty appendix', () => {
    const marker = '<!-- grillo:appendix -->';
    const twoMarkers = `version: 1\ndate: d\n\nBody\n${marker}\nAppendix\n${marker}\nmore`;

    expect(parsePrdVersion(twoMarkers, FILE)).toMatchObject({ body: 'Body', appendix: `Appendix\n${marker}\nmore` });
    expect(parsePrdVersion('version: 1\ndate: d\n\nOnly a body', FILE)).toMatchObject({ body: 'Only a body', appendix: '' });
    expect(parsePrdVersion(`version: 1\ndate: d\n\n${marker}\nAppendix`, FILE)).toMatchObject({ body: '', appendix: 'Appendix' });
  });

  it('reads a PRD version that says why it was written and who asked without an error, and writes it back byte for byte', () => {
    const version = parsePrdVersion(VERSION_WITH_WHY, FILE);

    expect(version).toMatchObject({ number: 2, date: '2026-10-26T15:00:00.000Z', appendix: '# Audit appendix' });
    expect(version.body.endsWith('# Elm Street tool share\n\n## Flows\n\n- A member borrows at the shed with their garden key card. [S2, Q2.1]\n')).toBe(true);
    expect(formatPrdVersion(version)).toBe(VERSION_WITH_WHY);
  });

  it.each([
    ['a member asked', { reason: 'asked', askedBy: 'ada-example' }, '[//]: # (grillo:v3:asked-by: ada-example)\n[//]: # (grillo:v3:reason: asked)'],
    ['the sections changed', { reason: 'sections-changed', askedBy: 'ben-example' }, '[//]: # (grillo:v3:asked-by: ben-example)\n[//]: # (grillo:v3:reason: sections-changed)'],
    ['feedback', { reason: 'feedback', askedBy: 'ada-example' }, '[//]: # (grillo:v3:asked-by: ada-example)\n[//]: # (grillo:v3:reason: feedback)'],
    ['every question was answered, so nobody asked', { reason: 'all-answered', askedBy: null }, '[//]: # (grillo:v3:asked-by:)\n[//]: # (grillo:v3:reason: all-answered)'],
  ] as const)('writes why a PRD version was written and who asked as two lines after the header, and reads them back: %s', (_case, why, lines) => {
    const version: PrdVersion = { number: 3, date: '2026-10-27T09:00:00.000Z', body: '# PRD\n\nBody [S1, Q2.1]', appendix: '# Audit', score: null, why };

    const file = formatPrdVersion(version);

    expect(file).toBe(`version: 3\ndate: 2026-10-27T09:00:00.000Z\n\n${lines}\n\n# PRD\n\nBody [S1, Q2.1]\n<!-- grillo:appendix -->\n# Audit`);
    expect(parsePrdVersion(file, FILE)).toEqual(version);
  });

  it('reads the two lines of a version another Grillo wrote: the body starts after them', () => {
    expect(parsePrdVersion(VERSION_WITH_WHY, FILE)).toMatchObject({
      why: { reason: 'asked', askedBy: 'ada-example' },
      body: '# Elm Street tool share\n\n## Flows\n\n- A member borrows at the shed with their garden key card. [S2, Q2.1]\n',
    });
  });

  it('reads the longest login GitHub allows as who asked', () => {
    const longest = 'a'.repeat(LONGEST_LOGIN);
    const file = `version: 2\ndate: 2026-10-26T15:00:00.000Z\n\n[//]: # (grillo:v2:asked-by: ${longest})\n[//]: # (grillo:v2:reason: asked)\n\n# PRD`;

    expect(parsePrdVersion(file, FILE).why).toEqual({ reason: 'asked', askedBy: longest });
  });

  // A Grillo from before the two lines copies them with the rest of the body when it edits version 3 into version 4.
  it('reads version 4 holding the pair of version 3, copied with its body, as "not recorded", every byte kept', () => {
    const ofVersion = (number: number): string =>
      `version: ${number}\ndate: 2026-10-27T09:00:00.000Z\n\n[//]: # (grillo:v3:asked-by: ada-example)\n[//]: # (grillo:v3:reason: feedback)\n\n# PRD\n<!-- grillo:appendix -->\n# Audit`;

    const copied = parsePrdVersion(ofVersion(4), FILE);

    expect(parsePrdVersion(ofVersion(3), FILE).why).toEqual({ reason: 'feedback', askedBy: 'ada-example' });
    expect(copied).not.toHaveProperty('why');
    expect(copied.body).toBe('[//]: # (grillo:v3:asked-by: ada-example)\n[//]: # (grillo:v3:reason: feedback)\n\n# PRD');
    expect(formatPrdVersion(copied)).toBe(ofVersion(4));
  });

  it('takes the two lines only when the number in the file name is the version they name', () => {
    const file = `version: 3\ndate: 2026-10-27T09:00:00.000Z\n\n[//]: # (grillo:v3:asked-by: ada-example)\n[//]: # (grillo:v3:reason: feedback)\n\n# PRD\n<!-- grillo:appendix -->\n# Audit`;

    const copiedWhole = parsePrdVersion(file, '.grillo/prd/v4.md', 4);

    expect(parsePrdVersion(file, '.grillo/prd/v3.md', 3).why).toEqual({ reason: 'feedback', askedBy: 'ada-example' });
    expect(copiedWhole).not.toHaveProperty('why');
    expect(copiedWhole.body).toBe('[//]: # (grillo:v3:asked-by: ada-example)\n[//]: # (grillo:v3:reason: feedback)\n\n# PRD');
    expect(formatPrdVersion(copiedWhole)).toBe(file);
  });

  // No writer leaves a version without a body, and such a file would not be written back as it was read.
  it('reads the two lines with no body after them as "not recorded", every byte kept', () => {
    const noBody = `version: 2\ndate: 2026-10-26T15:00:00.000Z\n\n${PAIR_OF_V2}\n\n<!-- grillo:appendix -->\n# Audit`;
    const nothingAfter = `version: 2\ndate: 2026-10-26T15:00:00.000Z\n\n${PAIR_OF_V2}\n`;
    const emptyBody = `version: 2\ndate: 2026-10-26T15:00:00.000Z\n\n${PAIR_OF_V2}\n\n\n<!-- grillo:appendix -->\n# Audit`;

    const version = parsePrdVersion(noBody, FILE);

    expect(version).not.toHaveProperty('why');
    expect(version.body).toBe(`${PAIR_OF_V2}\n`);
    expect(formatPrdVersion(version)).toBe(noBody);
    expect(parsePrdVersion(nothingAfter, FILE)).not.toHaveProperty('why');
    // An empty body as the store itself writes it keeps its line, so it still reads with its why and is written back unchanged.
    expect(parsePrdVersion(emptyBody, FILE)).toMatchObject({ why: { reason: 'asked', askedBy: 'ada-example' }, body: '' });
    expect(formatPrdVersion(parsePrdVersion(emptyBody, FILE))).toBe(emptyBody);
  });

  it('reads a version written before the two lines as "not recorded": no why, and nothing added when written back', () => {
    const before = 'version: 1\ndate: 2026-10-24T11:00:00.000Z\n\n# PRD\n\n<!-- grillo:appendix -->\n# Audit';

    const version = parsePrdVersion(before, FILE);

    expect(version).toEqual({ number: 1, date: '2026-10-24T11:00:00.000Z', body: '# PRD\n', appendix: '# Audit', score: null });
    expect(formatPrdVersion(version)).toBe(before);
  });

  // What the writing agent put there is never taken on trust: anything but the exact pair is body text, not a fact.
  it.each([
    ['an unknown reason word', '[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v2:reason: because)\n'],
    ['an empty reason', '[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v2:reason:)\n'],
    ['a reason in capitals', '[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v2:reason: Asked)\n'],
    ['two reason words', '[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v2:reason: asked feedback)\n'],
    ['a member asked, with nobody named', '[//]: # (grillo:v2:asked-by:)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['every question answered, with someone named', '[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v2:reason: all-answered)\n'],
    ['a name that is no login', '[//]: # (grillo:v2:asked-by: Ada Example)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['a login that is a path', '[//]: # (grillo:v2:asked-by: ../ada)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['a login holding markup', '[//]: # (grillo:v2:asked-by: <b>ada</b>)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['a login with a bracket', '[//]: # (grillo:v2:asked-by: ada)example)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['a login with a colon', '[//]: # (grillo:v2:asked-by: ada:example)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['a login with a hash', '[//]: # (grillo:v2:asked-by: #ada)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['a login with an equals sign', '[//]: # (grillo:v2:asked-by: ada=example)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['two logins', '[//]: # (grillo:v2:asked-by: ada-example, ben-example)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['the two lines the other way round', '[//]: # (grillo:v2:reason: asked)\n[//]: # (grillo:v2:asked-by: ada-example)\n'],
    ['only who asked', '[//]: # (grillo:v2:asked-by: ada-example)\n'],
    ['only the reason', '[//]: # (grillo:v2:reason: asked)\n'],
    ['who asked written twice', '[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v2:asked-by: ben-example)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['the reason written twice', '[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v2:reason: asked)\n[//]: # (grillo:v2:reason: feedback)\n'],
    ['no empty line after them', '[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v2:reason: asked)'],
    ['spaces before a line', ' [//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['HTML comments', '<!-- grillo:v2:asked-by: ada-example -->\n<!-- grillo:v2:reason: asked -->\n'],
    ['the lines below the title', '# Elm Street tool share\n\n[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['a login one letter longer than GitHub allows', `[//]: # (grillo:v2:asked-by: ${'a'.repeat(LONGEST_LOGIN + 1)})\n[//]: # (grillo:v2:reason: asked)\n`],
    ['a login of a hundred thousand letters', `[//]: # (grillo:v2:asked-by: ${'a'.repeat(100_000)})\n[//]: # (grillo:v2:reason: asked)\n`],
    ['the pair written twice', `${PAIR_OF_V2}\n\n[//]: # (grillo:v2:asked-by: ben-example)\n[//]: # (grillo:v2:reason: feedback)\n`],
    ['the pair, then the pair of an earlier version', `${PAIR_OF_V2}\n\n[//]: # (grillo:v1:asked-by: ben-example)\n[//]: # (grillo:v1:reason: feedback)\n`],
    ['the pair, then one more line that tries to be one', `${PAIR_OF_V2}\n\n[//]: # (grillo:v2:reason: feedback)\n`],
    ['the pair, and a second one below the title', `${PAIR_OF_V2}\n\n# Elm Street tool share\n\n[//]: # (grillo:v2:asked-by: ben-example)\n[//]: # (grillo:v2:reason: feedback)\n`],
    ['the pair, and a second one further in from the margin', `${PAIR_OF_V2}\n\n  [//]: # (grillo:v2:asked-by: ben-example)\n  [//]: # (grillo:v2:reason: feedback)\n`],
    ['the pair of the version before', '[//]: # (grillo:v1:asked-by: ada-example)\n[//]: # (grillo:v1:reason: asked)\n'],
    ['the pair of a later version', '[//]: # (grillo:v3:asked-by: ada-example)\n[//]: # (grillo:v3:reason: asked)\n'],
    ['a pair that names no version', '[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:reason: asked)\n'],
    ['the version named on who asked only', '[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:reason: asked)\n'],
    ['the version named on the reason only', '[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:v2:reason: asked)\n'],
    ['the two lines naming different versions', '[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v1:reason: asked)\n'],
    ['the version with a zero before it', '[//]: # (grillo:v02:asked-by: ada-example)\n[//]: # (grillo:v02:reason: asked)\n'],
    ['the version in capitals', '[//]: # (grillo:V2:asked-by: ada-example)\n[//]: # (grillo:V2:reason: asked)\n'],
    ['the version without its letter', '[//]: # (grillo:2:asked-by: ada-example)\n[//]: # (grillo:2:reason: asked)\n'],
    ['the version that only starts like this one', '[//]: # (grillo:v20:asked-by: ada-example)\n[//]: # (grillo:v20:reason: asked)\n'],
  ])('reads a version whose two lines are not the pair Grillo writes as "not recorded", every byte kept: %s', (_case, start) => {
    const file = `version: 2\ndate: 2026-10-26T15:00:00.000Z\n\n${start}\n# Elm Street tool share\n\n<!-- grillo:appendix -->\n# Audit`;

    const version = parsePrdVersion(file, FILE);

    expect(version).not.toHaveProperty('why');
    expect(version.body).toBe(`${start}\n# Elm Street tool share\n`);
    expect(formatPrdVersion(version)).toBe(file);
  });

  it('refuses the two facts written as header lines: no Grillo reads a version file with more than its two header lines', () => {
    const asHeaderLines = 'version: 2\ndate: 2026-10-26T15:00:00.000Z\nasked-by: ada-example\nreason: asked\n\n# PRD';

    expect(refusal(() => parsePrdVersion(asHeaderLines, FILE)).kind).toBe('backend');
  });

  it.each([
    ['not JSON', '{'],
    ['not a list', '{"login":"ada-example"}'],
    ['a null entry', '[null]'],
    ['an entry without a login', '[{"role":"","domains":[]}]'],
    ['a login that is not a GitHub login', '[{"login":"../ada","role":"","domains":[]}]'],
    ['domains that are not a list of text', '[{"login":"ada-example","role":"","domains":[null]}]'],
    ['a role that is not text', '[{"login":"ada-example","role":3,"domains":[]}]'],
    ['an invited date that is not text', '[{"login":"ada-example","role":"","domains":[],"invitedAt":1761297300000}]'],
    ['an invited date that is no moment', '[{"login":"ada-example","role":"","domains":[],"invitedAt":"last week"}]'],
    ['an invited date that is not in UTC', '[{"login":"ada-example","role":"","domains":[],"invitedAt":"2026-10-24T09:15:00+02:00"}]'],
    ['an invited date on a day that does not exist', '[{"login":"ada-example","role":"","domains":[],"invitedAt":"2026-13-45T09:15:00.000Z"}]'],
    ['a joined date that is no moment', '[{"login":"ada-example","role":"","domains":[],"joinedAt":""}]'],
    ['a joined date that is a list', '[{"login":"ada-example","role":"","domains":[],"joinedAt":["2026-10-24T09:15:00.000Z"]}]'],
    ['an inviter that is not a GitHub login', '[{"login":"ada-example","role":"","domains":[],"invitedBy":"../ben"}]'],
    ['an inviter that is not text', '[{"login":"ada-example","role":"","domains":[],"invitedBy":{"login":"ben-example"}}]'],
    ['the same login twice', '[{"login":"ada-example","role":"","domains":[]},{"login":"ada-example","role":"","domains":[]}]'],
    ['the same login twice in different case', '[{"login":"ada-example","role":"","domains":[]},{"login":"Ada-Example","role":"","domains":[]}]'],
  ])('refuses a members file with %s as a backend error naming the file', (_case, text) => {
    expect(refusal(() => parseMembers(text, FILE))).toMatchObject({ kind: 'backend', message: expect.stringContaining(FILE) });
  });

  it.each([
    ['not JSON', '{'],
    ['null', 'null'],
    ['a list', '["Clinic booking app"]'],
    ['no name', '{}'],
    ['a null name', '{"name":null}'],
    ['a name that is not text', '{"name":42}'],
    ['a blank name', '{"name":"  "}'],
    ['a name on two lines', '{"name":"Clinic\\nbooking app"}'],
    ['a name longer than Grillo allows', JSON.stringify({ name: 'a'.repeat(101) })],
  ])('refuses a name file with %s as a backend error naming the file', (_case, text) => {
    expect(refusal(() => parseProjectName(text, FILE))).toMatchObject({ kind: 'backend', message: expect.stringContaining(FILE) });
  });

  it.each([
    ['not JSON', 'sections'],
    ['no sections list', '{}'],
    ['a null section', '{"sections":[null]}'],
    ['a section without a note', '{"sections":[{"name":"Problem"}]}'],
  ])('refuses a structure file with %s', (_case, text) => {
    expect(refusal(() => parseStructure(text, FILE)).kind).toBe('backend');
  });

  it.each([
    ['null', 'null'],
    ['an overall that is not a number', '{"overall":"6","criteria":[],"sections":[]}'],
    ['a null criterion', '{"overall":6,"criteria":[null],"sections":[]}'],
    ['a section without a comment', '{"overall":6,"criteria":[],"sections":[{"name":"P","mark":6}]}'],
  ])('refuses a score file with %s', (_case, text) => {
    expect(refusal(() => parseScore(text, FILE)).kind).toBe('backend');
  });

  it.each([
    ['no header block', 'just text'],
    ['a header line missing', 'kind: meeting\nwho: Ben\nwhere: call\n\ntext'],
    ['header lines out of order', 'who: Ben\nkind: meeting\nwhen: w\nwhere: call\n\ntext'],
    ['an unknown kind', 'kind: rumour\nwho: Ben\nwhen: w\nwhere: call\n\ntext'],
    ['a header line without a colon', 'kind meeting\nwho: Ben\nwhen: w\nwhere: call\n\ntext'],
    ['who recorded it as a fifth header line', 'kind: meeting\nwho: Ben\nwhen: w\nwhere: call\nrecorded-by: ada-example\n\ntext'],
  ])('refuses a source file with %s', (_case, text) => {
    expect(refusal(() => parseSource(text, 'S1', FILE)).kind).toBe('backend');
  });

  it.each([
    ['a session with consent by someone but no moment', 'date: d\npresent: ada-example\nconsent-by: ada-example\nconsent-at:\n\n'],
    ['a PRD version whose number is not a number', 'version: two\ndate: d\n\nbody'],
  ])('refuses %s', (_case, text) => {
    const read = text.startsWith('version') ? () => parsePrdVersion(text, FILE) : () => parseSession(text, 'id', FILE);
    expect(refusal(read).kind).toBe('backend');
  });
});

describe('Grillo folder records: how a meeting ended', () => {
  const ID = '2026-10-24-091500';
  const HEADER = 'date: 2026-10-24T09:15:00.000Z\npresent: ada-example\nconsent-by: ada-example\nconsent-at: 2026-10-24T09:16:00.000Z\n\n';
  const LINES = [
    '[//]: # (grillo:ended-at: 2026-10-24T10:02:00.000Z)',
    '[//]: # (grillo:recorded-seconds: 2760)',
    '[//]: # (grillo:answered: Q2.1, Q12.3)',
    '[//]: # (grillo:skipped: Q3.1)',
    '[//]: # (grillo:finished: 2)',
    '[//]: # (grillo:left-open: 3, 14)',
  ];
  const END = { endedAt: '2026-10-24T10:02:00.000Z', recordedSeconds: 2760, answered: ['Q2.1', 'Q12.3'], skipped: ['Q3.1'], finished: [2], leftOpen: [3, 14] };
  /** The six lines with line `index` replaced. */
  const replacingLine = (index: number, line: string): string[] => LINES.map((entry, at) => (at === index ? line : entry));
  const longText = (lines: string[], after = '\n\nAda: hello.'): string => `${lines.join('\n')}${after}`;

  it('reads the six lines after the header, in order, and the transcript after their empty line', () => {
    const session = parseSession(`${HEADER}${longText(LINES)}`, ID, FILE);

    expect(session).toMatchObject({ consent: { by: 'ada-example' }, transcript: 'Ada: hello.', end: END });
    expect(formatSession(session)).toBe(`${HEADER}${longText(LINES)}`);
  });

  it('writes and reads empty lists, no seconds and an empty transcript', () => {
    const session: GrillingSession = {
      id: ID,
      date: '2026-10-24T09:15:00.000Z',
      present: [],
      consent: null,
      transcript: '',
      end: { endedAt: '2026-10-24T09:15:30.000Z', recordedSeconds: 0, answered: [], skipped: [], finished: [], leftOpen: [] },
    };

    const file = formatSession(session);

    expect(file).toContain('\nconsent-at:\n\n[//]: # (grillo:ended-at: 2026-10-24T09:15:30.000Z)\n[//]: # (grillo:recorded-seconds: 0)\n[//]: # (grillo:answered:)\n');
    expect(parseSession(file, ID, FILE)).toEqual(session);
  });

  it('reads Windows line endings as the same session', () => {
    expect(parseSession(`${HEADER}${longText(LINES)}`.replace(/\n/g, '\r\n'), ID, FILE)).toMatchObject({ transcript: 'Ada: hello.', end: END });
  });

  it.each([
    ['the lines in another order', longText([LINES[1], LINES[0], ...LINES.slice(2)])],
    ['a line missing', longText(LINES.slice(0, 5))],
    ['a line twice', longText([LINES[0], ...LINES])],
    ['no empty line after them', longText(LINES, '\nAda: hello.')],
    ['nothing after their empty line', longText(LINES, '\n')],
    ['the six lines again below the transcript', `${longText(LINES)}\n${LINES.join('\n')}`],
    ['a line in from the margin below the transcript', `${longText(LINES)}\n   [//]: # (grillo:note)`],
    ['an end time that is no moment', longText(replacingLine(0, '[//]: # (grillo:ended-at: soon)'))],
    ['an end time not in UTC', longText(replacingLine(0, '[//]: # (grillo:ended-at: 2026-10-24T10:02:00.000+01:00)'))],
    ['no end time', longText(replacingLine(0, '[//]: # (grillo:ended-at:)'))],
    ['negative seconds', longText(replacingLine(1, '[//]: # (grillo:recorded-seconds: -1)'))],
    ['seconds with a fraction', longText(replacingLine(1, '[//]: # (grillo:recorded-seconds: 1.5)'))],
    ['seconds with a leading zero', longText(replacingLine(1, '[//]: # (grillo:recorded-seconds: 01)'))],
    ['no seconds', longText(replacingLine(1, '[//]: # (grillo:recorded-seconds:)'))],
    ['codes split by a semicolon', longText(replacingLine(2, '[//]: # (grillo:answered: Q2.1; Q12.3)'))],
    ['a code in brackets', longText(replacingLine(2, '[//]: # (grillo:answered: [Q2.1])'))],
    ['a code with a colon', longText(replacingLine(2, '[//]: # (grillo:answered: Q2:1)'))],
    ['a code with a hash', longText(replacingLine(3, '[//]: # (grillo:skipped: #Q3.1)'))],
    ['a code with an equals sign', longText(replacingLine(3, '[//]: # (grillo:skipped: Q3=1)'))],
    ['a code with a bracket inside', longText(replacingLine(3, '[//]: # (grillo:skipped: Q3.1))'))],
    ['a code in small letters', longText(replacingLine(3, '[//]: # (grillo:skipped: q3.1)'))],
    ['a code named twice', longText(replacingLine(2, '[//]: # (grillo:answered: Q2.1, Q2.1)'))],
    ['a ticket with a hash', longText(replacingLine(4, '[//]: # (grillo:finished: #2)'))],
    ['ticket zero', longText(replacingLine(4, '[//]: # (grillo:finished: 0)'))],
    ['a ticket with a leading zero', longText(replacingLine(5, '[//]: # (grillo:left-open: 3, 014)'))],
    ['a ticket named twice', longText(replacingLine(5, '[//]: # (grillo:left-open: 3, 3)'))],
    ['an empty item', longText(replacingLine(5, '[//]: # (grillo:left-open: 3,, 14)'))],
    ['a name in other capitals', longText(replacingLine(4, '[//]: # (grillo:Finished: 2)'))],
    ['HTML comments', longText(LINES.map((line) => line.replace('[//]: # (', '<!-- ').replace(/\)$/, ' -->')))],
  ])('reads a session whose lines have %s as "not recorded", every byte kept in the transcript', (_case, text) => {
    const session = parseSession(`${HEADER}${text}`, ID, FILE);

    expect(session).not.toHaveProperty('end');
    expect(session.transcript).toBe(text);
    expect(formatSession(session)).toBe(`${HEADER}${text}`);
  });
});

describe('Grillo folder records: who recorded a source', () => {
  const HEADER = 'kind: own-time-answer\nwho: Ben Example, product\nwhen: 2026-10-24T09:10:00.000Z\nwhere: Grillo, own-time chat on ticket #2\n\n';
  const recorderLine = (value: string): string => `[//]: # (grillo:recorded-by:${value === '' ? '' : ` ${value}`})`;
  const TEXT = 'Members borrow at the shed with their garden key card.';

  it('reads the line after the header as who recorded it, the text after its empty line, and writes the file back byte for byte', () => {
    const source = parseSource(SOURCE_WITH_RECORDER, 'S3', FILE);

    expect(source).toEqual({
      code: 'S3',
      kind: 'own-time-answer',
      who: 'Ben Example, product',
      when: '2026-10-24T09:10:00.000Z',
      where: 'Grillo, own-time chat on ticket #2',
      recordedBy: 'ada-example',
      text: TEXT,
    });
    expect(formatSource(source)).toBe(SOURCE_WITH_RECORDER);
  });

  it('reads a source written before the line, four header lines only, as "not recorded" and writes it back as it was', () => {
    const older = `${HEADER}${TEXT}`;

    const source = parseSource(older, 'S1', FILE);

    expect(source).not.toHaveProperty('recordedBy');
    expect(source.text).toBe(TEXT);
    expect(formatSource(source)).toBe(older);
  });

  it.each([
    ['the longest login GitHub allows', 'a'.repeat(LONGEST_LOGIN)],
    ['a company-managed login with its one underscore', 'mona-cat_octo'],
    ['a login in capitals', 'Ada-Example'],
  ])('reads %s as who recorded it', (_case, login) => {
    expect(parseSource(`${HEADER}${recorderLine(login)}\n\n${TEXT}`, 'S1', FILE).recordedBy).toBe(login);
  });

  it('writes and reads who recorded a source with an empty text, and Windows line endings as the same source', () => {
    const empty: Source = { code: 'S1', kind: 'meeting', who: 'ada-example', when: '2026-10-24T09:10:00.000Z', where: 'call', recordedBy: 'ada-example', text: '' };

    expect(parseSource(formatSource(empty), 'S1', FILE)).toEqual(empty);
    expect(parseSource(SOURCE_WITH_RECORDER.replace(/\n/g, '\r\n'), 'S3', FILE)).toMatchObject({ recordedBy: 'ada-example', text: TEXT });
  });

  it.each([
    ['no empty line after it', `${recorderLine('ada-example')}\n${TEXT}`],
    ['nothing after its empty line', `${recorderLine('ada-example')}\n`],
    ['the line twice', `${recorderLine('ada-example')}\n${recorderLine('ada-example')}\n\n${TEXT}`],
    ['the line again below the text', `${recorderLine('ada-example')}\n\n${TEXT}\n${recorderLine('ben-example')}`],
    ['a line in from the margin below the text', `${recorderLine('ada-example')}\n\n${TEXT}\n   [//]: # (grillo:note)`],
    ['no login', `${recorderLine('')}\n\n${TEXT}`],
    ['two logins', `${recorderLine('ada-example, ben-example')}\n\n${TEXT}`],
    ['a login with an at sign', `${recorderLine('@ada-example')}\n\n${TEXT}`],
    ['a login in brackets', `${recorderLine('[ada-example]')}\n\n${TEXT}`],
    ['a login with a colon', `${recorderLine('ada:example')}\n\n${TEXT}`],
    ['a login with a hash', `${recorderLine('#ada-example')}\n\n${TEXT}`],
    ['a login with an equals sign', `${recorderLine('ada=example')}\n\n${TEXT}`],
    ['a login with a bracket inside', `${recorderLine('ada-example)')}\n\n${TEXT}`],
    ['a login longer than GitHub allows', `${recorderLine('a'.repeat(LONGEST_LOGIN + 1))}\n\n${TEXT}`],
    ['a name in other capitals', `[//]: # (grillo:Recorded-by: ada-example)\n\n${TEXT}`],
    ['an HTML comment', `<!-- grillo:recorded-by: ada-example -->\n\n${TEXT}`],
    ['the line of another fact', `[//]: # (grillo:answer-from: ada-example)\n\n${TEXT}`],
  ])('reads a source whose text starts with %s as "not recorded", every byte kept in the text', (_case, text) => {
    const source = parseSource(`${HEADER}${text}`, 'S1', FILE);

    expect(source).not.toHaveProperty('recordedBy');
    expect(source.text).toBe(text);
    expect(formatSource(source)).toBe(`${HEADER}${text}`);
  });
});

describe('Grillo folder records: the last sorting', () => {
  const NOW = new Date('2026-10-24T12:00:00.000Z');
  const SORTING = { sortedAt: '2026-10-22T09:15:00.000Z', sortedBy: 'ada-example', members: ['ada-example', 'ben-example'] };
  const file = (fields: object): string => JSON.stringify({ ...SORTING, ...fields });

  it('reads the file the sorting agent writes, as docs/store-layout.md shows it, and writes it back byte for byte', () => {
    const written = formatSorting(SORTING);

    expect(parseSorting(written, FILE)).toEqual(SORTING);
    expect(lastSortingIn(written, NOW)).toEqual(SORTING);
    expect(lastSortingIn(written.replace(/\n/g, '\r\n'), NOW)).toEqual(SORTING);
  });

  it('reads a sorting that ran this very moment, and keeps fields it does not know out of what it returns', () => {
    expect(lastSortingIn(file({ sortedAt: NOW.toISOString(), note: 'x' }), NOW)).toEqual({ ...SORTING, sortedAt: NOW.toISOString() });
  });

  it.each<[string, string | null]>([
    ['no file', null],
    ['an empty file', ''],
    ['text that is not JSON', 'sortedAt: today'],
    ['a list', JSON.stringify([SORTING])],
    ['null', 'null'],
    ['no moment', file({ sortedAt: undefined })],
    ['a moment that is a number', file({ sortedAt: 1761124500000 })],
    ['a moment that is no date', file({ sortedAt: 'last Tuesday' })],
    ['a moment not in UTC', file({ sortedAt: '2026-10-22T09:15:00.000+02:00' })],
    ['a moment in the future', file({ sortedAt: '2026-10-24T12:00:00.001Z' })],
    ['no one who ran it', file({ sortedBy: undefined })],
    ['who ran it as no login', file({ sortedBy: 'ada example' })],
    ['who ran it as a list', file({ sortedBy: ['ada-example'] })],
    ['no members', file({ members: undefined })],
    ['members as text', file({ members: 'ada-example, ben-example' })],
    ['a member that is null', file({ members: ['ada-example', null] })],
    ['a member that is no login', file({ members: ['ada-example', '../ben'] })],
  ])('reads %s as not recorded, and never fails', (_case, content) => {
    expect(lastSortingIn(content, NOW)).toBeNull();
  });

  it('refuses a damaged file as a backend error naming it, for the fixture check', () => {
    expect(() => parseSorting(file({ members: [42] }), FILE)).toThrow(StoreError);
    expect(() => parseSorting('{', FILE)).toThrow(`${FILE} is not in the format Grillo writes`);
  });

  it('reads an empty members list and a member listed twice as written: the count of who joined since reads a list', () => {
    expect(lastSortingIn(file({ members: [] }), NOW)?.members).toEqual([]);
    expect(lastSortingIn(file({ members: ['ada-example', 'ada-example'] }), NOW)?.members).toEqual(['ada-example', 'ada-example']);
  });
});
