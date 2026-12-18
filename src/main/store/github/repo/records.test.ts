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
  formatStructure,
  parseMembers,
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

/**
 * A PRD version file that says why it was written and who asked (docs/store-layout.md): two Markdown comment lines
 * after the header's empty line, where a Grillo that knows nothing of them reads them as part of the body.
 */
const VERSION_WITH_WHY = [
  'version: 2',
  'date: 2026-10-26T15:00:00.000Z',
  '',
  '[//]: # (grillo:asked-by: ada-example)',
  '[//]: # (grillo:reason: asked)',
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
    ['a member asked', { reason: 'asked', askedBy: 'ada-example' }, '[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:reason: asked)'],
    ['the sections changed', { reason: 'sections-changed', askedBy: 'ben-example' }, '[//]: # (grillo:asked-by: ben-example)\n[//]: # (grillo:reason: sections-changed)'],
    ['feedback', { reason: 'feedback', askedBy: 'ada-example' }, '[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:reason: feedback)'],
    ['every question was answered, so nobody asked', { reason: 'all-answered', askedBy: null }, '[//]: # (grillo:asked-by:)\n[//]: # (grillo:reason: all-answered)'],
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

  it('reads a version written before the two lines as "not recorded": no why, and nothing added when written back', () => {
    const before = 'version: 1\ndate: 2026-10-24T11:00:00.000Z\n\n# PRD\n\n<!-- grillo:appendix -->\n# Audit';

    const version = parsePrdVersion(before, FILE);

    expect(version).toEqual({ number: 1, date: '2026-10-24T11:00:00.000Z', body: '# PRD\n', appendix: '# Audit', score: null });
    expect(formatPrdVersion(version)).toBe(before);
  });

  // What the writing agent put there is never taken on trust: anything but the exact pair is body text, not a fact.
  it.each([
    ['an unknown reason word', '[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:reason: because)\n'],
    ['an empty reason', '[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:reason:)\n'],
    ['a reason in capitals', '[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:reason: Asked)\n'],
    ['two reason words', '[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:reason: asked feedback)\n'],
    ['a member asked, with nobody named', '[//]: # (grillo:asked-by:)\n[//]: # (grillo:reason: asked)\n'],
    ['every question answered, with someone named', '[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:reason: all-answered)\n'],
    ['a name that is no login', '[//]: # (grillo:asked-by: Ada Example)\n[//]: # (grillo:reason: asked)\n'],
    ['a login that is a path', '[//]: # (grillo:asked-by: ../ada)\n[//]: # (grillo:reason: asked)\n'],
    ['a login holding markup', '[//]: # (grillo:asked-by: <b>ada</b>)\n[//]: # (grillo:reason: asked)\n'],
    ['a login with a bracket', '[//]: # (grillo:asked-by: ada)example)\n[//]: # (grillo:reason: asked)\n'],
    ['a login with a colon', '[//]: # (grillo:asked-by: ada:example)\n[//]: # (grillo:reason: asked)\n'],
    ['a login with a hash', '[//]: # (grillo:asked-by: #ada)\n[//]: # (grillo:reason: asked)\n'],
    ['a login with an equals sign', '[//]: # (grillo:asked-by: ada=example)\n[//]: # (grillo:reason: asked)\n'],
    ['two logins', '[//]: # (grillo:asked-by: ada-example, ben-example)\n[//]: # (grillo:reason: asked)\n'],
    ['the two lines the other way round', '[//]: # (grillo:reason: asked)\n[//]: # (grillo:asked-by: ada-example)\n'],
    ['only who asked', '[//]: # (grillo:asked-by: ada-example)\n'],
    ['only the reason', '[//]: # (grillo:reason: asked)\n'],
    ['who asked written twice', '[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:asked-by: ben-example)\n[//]: # (grillo:reason: asked)\n'],
    ['the reason written twice', '[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:reason: asked)\n[//]: # (grillo:reason: feedback)\n'],
    ['no empty line after them', '[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:reason: asked)'],
    ['spaces before a line', ' [//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:reason: asked)\n'],
    ['HTML comments', '<!-- grillo:asked-by: ada-example -->\n<!-- grillo:reason: asked -->\n'],
    ['the lines below the title', '# Elm Street tool share\n\n[//]: # (grillo:asked-by: ada-example)\n[//]: # (grillo:reason: asked)\n'],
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
