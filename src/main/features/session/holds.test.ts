import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentInfo } from '../../../shared/agents';
import { MAX_ANSWER_OPTIONS, MAX_OPTION_LENGTH, MAX_REASON_LENGTH } from '../../../shared/session';
import {
  forgetLiveAgents,
  heldTicketsIn,
  HOLD_MAKING_LIMIT_MS,
  isProcessAlive,
  LEFT_FOLDER,
  LIVE_AGENTS_FOLDER,
  MEETING_HOLDS_FOLDER,
  outcomeFrom,
  OUTCOMES_FOLDER,
  QUESTION_FILE,
  readLeftTickets,
  readOutcomes,
  readTicketHolds,
  recordingLiveAgents,
  recordLiveAgents,
  releaseHoldsOf,
  releaseLeftBehindHolds,
  releasingHoldsOfStoppedTabs,
  releasingLeftBehindHoldsOfStartedTabs,
  TAB_FILE,
} from './holds';

// Made-up session ids and tab ids only. The skill's own test checks these readings against the commands it runs.
const SESSION = '2026-10-30-140000';

let project: string | undefined;
afterEach(() => {
  if (project) rmSync(project, { recursive: true, force: true });
  project = undefined;
});

function projectWith(holds: Record<string, string | null>): string {
  project = mkdtempSync(join(tmpdir(), 'grillo-holds-'));
  for (const [entry, tab] of Object.entries(holds)) {
    const folder = join(project, MEETING_HOLDS_FOLDER, SESSION, entry);
    mkdirSync(folder, { recursive: true });
    if (tab !== null) writeFileSync(join(folder, TAB_FILE), tab);
  }
  return project;
}

describe('reading the tickets a live session holds', () => {
  it('reads only ticket folders whose tab file names a tab, at once too (as the app quits)', async () => {
    const folder = projectWith({ '3': 'tab-1\n', '8': '', '12': null, notes: 'tab-2', '0': 'tab-3', '07': 'tab-4' });

    const holds = await readTicketHolds(folder, SESSION);

    expect(holds.map(({ ticket, agentId }) => ({ ticket, agentId }))).toEqual([{ ticket: 3, agentId: 'tab-1' }]);
    expect(holds[0].heldAt).toBeGreaterThan(0);
    expect(heldTicketsIn(folder, SESSION)).toEqual([3]);
  });

  it.each([
    ['one of three', '1 of 3', { at: 1, of: 3 }],
    ['a line break after it', '2 of 3\n', { at: 2, of: 3 }],
    ['Windows line break', '3 of 3\r\n', { at: 3, of: 3 }],
    ['no file yet', null, undefined],
    ['an empty file', '', undefined],
    ['words', 'the second one', undefined],
    ['no total', '2 of', undefined],
    ['question zero', '0 of 3', undefined],
    ['a total of zero', '0 of 0', undefined],
    ['more than the total', '4 of 3', undefined],
    ['a negative number', '-1 of 3', undefined],
    ['leading zeros', '01 of 3', undefined],
    ['a fraction', '1.5 of 3', undefined],
    ['a second line', '1 of 3\n2 of 3', undefined],
    ['a number too big to count', `1 of ${'9'.repeat(400)}`, undefined],
  ])('reads the question at hand from its question file, leaving out anything malformed: %s', async (_case, written, question) => {
    const folder = projectWith({ '3': 'tab-1' });
    if (written !== null) writeFileSync(join(folder, MEETING_HOLDS_FOLDER, SESSION, '3', QUESTION_FILE), written);

    const [hold] = await readTicketHolds(folder, SESSION);

    expect(hold.ticket).toBe(3);
    expect(hold.question).toEqual(question);
  });

  /** What the hold of ticket 3 says its agent asks, after the agent wrote `written` into its question file. */
  async function questionRead(written: string | Buffer): Promise<unknown> {
    const folder = projectWith({ '3': 'tab-1' });
    writeFileSync(join(folder, MEETING_HOLDS_FOLDER, SESSION, '3', QUESTION_FILE), written);
    const [hold] = await readTicketHolds(folder, SESSION);
    expect([hold.ticket, hold.agentId]).toEqual([3, 'tab-1']);
    return hold.question;
  }

  const OPTIONS = ['Yes, up to 2 hours before', 'Yes, at any time', 'No, only the clinic can cancel that late'];

  it.each([
    ['code, place and three options', `Q3.2\n2 of 3\n${OPTIONS.join('\n')}\n`, OPTIONS],
    ['no options', 'Q3.2\n2 of 3\n', []],
    ['no line break at the end', `Q3.2\n2 of 3\n${OPTIONS[0]}`, [OPTIONS[0]]],
    ['Windows line breaks and a byte order mark', `\ufeffQ3.2\r\n2 of 3\r\n${OPTIONS.join('\r\n')}\r\n`, OPTIONS],
    ['spaces around each line and empty lines between', `  Q3.2  \n\n 2 of 3 \n\n  ${OPTIONS[0]}  \n\n${OPTIONS[1]}\n\n`, OPTIONS.slice(0, 2)],
  ])('reads a question file complete: %s', async (_case, written, options) => {
    expect(await questionRead(written)).toEqual({ at: 2, of: 3, code: 'Q3.2', options });
  });

  it('cuts more options than a question may have to the first ones, and reads a repeated option once', async () => {
    const six = ['One', 'Two', 'Two', 'Three', 'Four', 'Five', 'Six'];

    expect(await questionRead(`Q3.1\n1 of 3\n${six.join('\n')}`)).toEqual({ at: 1, of: 3, code: 'Q3.1', options: ['One', 'Two', 'Three', 'Four'] });
    expect(MAX_ANSWER_OPTIONS).toBe(4);
  });

  it.each([
    ['terminal escape codes', 'Yes \u001b[31mnow\u001b[0m\u0007', 'Yes [31mnow [0m'],
    ['a null byte and a tab', 'Yes\u0000,\tat any time', 'Yes , at any time'],
    ['marks that turn the text around on screen', '\u202eoN\u202c \u2066sey\u2069', 'oN sey'],
    ['a line separator that is no line break', 'Yes\u2028No', 'Yes No'],
    ['markup, kept as the text it is', '<img src=x onerror=alert(1)> <b>Yes</b>', '<img src=x onerror=alert(1)> <b>Yes</b>'],
    ['characters that show nothing inside a word', 'Y\u200be\u2060s\u00ad, at\ufeff any time', 'Yes, at any time'],
  ])('passes an option on as one line of plain text: %s', async (_case, written, option) => {
    expect(await questionRead(`Q3.2\n2 of 3\n${written}\n`)).toEqual({ at: 2, of: 3, code: 'Q3.2', options: [option] });
  });

  it.each([
    ['a zero-width space', '\u200b'],
    ['a word joiner', '\u2060'],
    ['a soft hyphen', '\u00ad'],
    ['a zero-width joiner and a zero-width non-joiner', '\u200d\u200c'],
    ['a blank filler letter', '\u3164'],
    ['a blank braille pattern', '\u2800'],
    ['a left-to-right mark between spaces', ' \u200e \u00a0'],
    ['a variation selector on nothing', '\ufe0f'],
  ])('reads an option that shows nothing as not written, and one that only differs by it as the same answer: %s', async (_case, nothing) => {
    expect(await questionRead(`Q3.2\n2 of 3\n${nothing}\nYes\nYes${nothing}\n${nothing}Yes\nNo\n`)).toEqual({ at: 2, of: 3, code: 'Q3.2', options: ['Yes', 'No'] });
    expect(await questionRead(`Q3.2\n2 of 3\n${nothing}\n`)).toEqual({ at: 2, of: 3, code: 'Q3.2', options: [] });
  });

  it('cuts an option at a fixed length, marked as cut, without splitting a character', async () => {
    const long = `${'a'.repeat(MAX_OPTION_LENGTH - 2)}😀😀 and ten thousand more ${'b'.repeat(10_000)}`;

    const question = (await questionRead(`Q3.2\n2 of 3\n${long}\nShort\n`)) as { options: string[] };

    expect(question.options).toEqual([`${'a'.repeat(MAX_OPTION_LENGTH - 2)}😀…`, 'Short']);
    expect(Array.from(question.options[0])).toHaveLength(MAX_OPTION_LENGTH);
  });

  it('reads only the start of an oversized question file, so its size costs nothing', async () => {
    const endless = `Q3.2\n2 of 3\n${Array.from({ length: 200_000 }, (_, at) => `Option ${at}`).join('\n')}`;

    expect(await questionRead(endless)).toEqual({ at: 2, of: 3, code: 'Q3.2', options: ['Option 0', 'Option 1', 'Option 2', 'Option 3'] });
    expect(await questionRead('x'.repeat(2_000_000))).toBeUndefined();
  });

  it.each([
    ['the code of another ticket', 'Q8.2\n2 of 3\nYes\n'],
    ['a code with no question number', 'Q3\n2 of 3\nYes\n'],
    ['question zero', 'Q3.0\n2 of 3\n'],
    ['a small letter', 'q3.2\n2 of 3\n'],
    ['leading zeros in the code', 'Q03.2\n2 of 3\n'],
    ['a question number too big to count', `Q3.${'9'.repeat(400)}\n2 of 3\n`],
    ['a ticket number too big to count', `Q${'9'.repeat(400)}.1\n2 of 3\n`],
    ['a code and no place', 'Q3.2\n'],
    ['a code and an option, no place', 'Q3.2\nYes\n'],
    ['the place before the code', '2 of 3\nQ3.2\nYes\n'],
    ['a place past the total', 'Q3.2\n4 of 3\nYes\n'],
    ['words where the code should be', 'the second one\n2 of 3\n'],
    ['a code in brackets', '[Q3.2]\n2 of 3\n'],
    ['a code with a colon after it', 'Q3.2:\n2 of 3\n'],
    ['a hash for the Q', '#3.2\n2 of 3\n'],
    ['an equals sign for the dot', 'Q3=2\n2 of 3\n'],
    ['two codes on the line', 'Q3.2 Q3.3\n2 of 3\n'],
    ['a line break inside the code', 'Q3.\n2\n2 of 3\n'],
    ['code and place on one line', 'Q3.2: 2 of 3\n'],
    ['the word null', 'null'],
    ['null as the code', 'null\n2 of 3\n'],
    ['JSON', '{"code":"Q3.2","at":2,"of":3,"options":["Yes"]}'],
    ['JSON over several lines', '{\n"code": "Q3.2",\n"options": [null, 7]\n}'],
    ['a null byte in the code', 'Q3.2\u0000\n2 of 3\n'],
    ['bytes that are no text', Buffer.from([0xff, 0xfe, 0x51, 0x00, 0x33, 0x00, 0x0a, 0x00])],
    ['only line breaks', '\n\r\n\n'],
  ])('reads a malformed question file as nothing said, and still reads the hold: %s', async (_case, written) => {
    expect(await questionRead(written)).toBeUndefined();
  });

  it('reads a folder where the question file should be as nothing said, and still reads the hold', async () => {
    const folder = projectWith({ '3': 'tab-1' });
    mkdirSync(join(folder, MEETING_HOLDS_FOLDER, SESSION, '3', QUESTION_FILE));

    expect(await readTicketHolds(folder, SESSION)).toEqual([{ ticket: 3, agentId: 'tab-1', heldAt: expect.any(Number) }]);
  });

  it('finds no holds in a session that holds nothing yet, and refuses what is no session id', async () => {
    const folder = projectWith({});

    expect(await readTicketHolds(folder, SESSION)).toEqual([]);
    expect(heldTicketsIn(folder, SESSION)).toEqual([]);
    await expect(readTicketHolds(folder, '../..')).rejects.toThrow("'../..' is not a session id");
    expect(() => heldTicketsIn(folder, '../..')).toThrow("'../..' is not a session id");
  });
});

describe('reading what a meeting agent says happened', () => {
  /** A project where each of the agents wrote its outcomes file; a Buffer is written as it is, null makes a folder there. */
  function projectWithOutcomes(outcomes: Record<string, string | Buffer | null>): string {
    const folder = projectWith({});
    const said = join(folder, MEETING_HOLDS_FOLDER, SESSION, OUTCOMES_FOLDER);
    mkdirSync(said, { recursive: true });
    for (const [agentId, written] of Object.entries(outcomes)) {
      if (written === null) mkdirSync(join(said, agentId));
      else writeFileSync(join(said, agentId), written);
    }
    return folder;
  }

  it.each([
    ['an answer recorded', 'recorded Q3.2', { kind: 'recorded', question: 'Q3.2' }],
    ['a Windows line break and a byte order mark around it', '\ufeffskipped Q12.1\r', { kind: 'skipped', question: 'Q12.1' }],
    ['an answer not recorded, and why', 'not recorded: The talk did not say who decides.', { kind: 'not-recorded', reason: 'The talk did not say who decides.' }],
    ['a reason with a colon and markup in it', 'not recorded: Two answers: <b>yes</b> and no.', { kind: 'not-recorded', reason: 'Two answers: <b>yes</b> and no.' }],
    ['a question skipped', 'skipped Q3.2', { kind: 'skipped', question: 'Q3.2' }],
    ['no ticket fits the people here', 'nothing fits', { kind: 'nothing-fits' }],
    ['every ticket for them is answered', '  everything answered  ', { kind: 'everything-answered' }],
  ])('reads an outcome line: %s', (_case, line, outcome) => {
    expect(outcomeFrom(line)).toEqual(outcome);
  });

  it('passes the reason on as one line of plain text, cut at a fixed length and marked as cut', () => {
    expect(outcomeFrom('not recorded: \u001b[31mNo\u0000 single\tanswer\u202e was\u200b heard.\u2060')).toEqual({ kind: 'not-recorded', reason: '[31mNo single answer was heard.' });
    const cut = outcomeFrom(`not recorded: ${'why '.repeat(50_000)}`) as { reason: string };
    expect(Array.from(cut.reason)).toHaveLength(MAX_REASON_LENGTH);
    expect(cut.reason.endsWith('why…')).toBe(true);
  });

  it.each([
    ['an empty line', ''],
    ['recorded, with no question', 'recorded'],
    ['recorded, with half a code', 'recorded Q3'],
    ['recorded, with two questions', 'recorded Q3.2 Q3.3'],
    ['recorded, with a question number too big to count', `recorded Q3.${'9'.repeat(400)}`],
    ['a capital letter', 'Recorded Q3.2'],
    ['recorded, with a colon', 'recorded: Q3.2'],
    ['recorded, with an equals sign', 'recorded=Q3.2'],
    ['recorded, with the code in brackets', 'recorded [Q3.2]'],
    ['recorded, with a hash for the Q', 'recorded #3.2'],
    ['recorded, with a line break before the code', 'recorded\nQ3.2'],
    ['recorded, with a line break inside the code', 'recorded Q3.\n2'],
    ['skipped, with no question', 'skipped'],
    ['skipped, with question zero', 'skipped Q3.0'],
    ['not recorded, with no reason', 'not recorded:'],
    ['not recorded, with a reason of spaces and control characters', 'not recorded: \u0000 \t'],
    ['not recorded, with a zero-width space for a reason', 'not recorded: \u200b'],
    ['not recorded, with a word joiner for a reason', 'not recorded:\u2060'],
    ['not recorded, with a soft hyphen for a reason', 'not recorded: \u00ad'],
    ['not recorded, with blank fillers for a reason', 'not recorded: \u3164 \u2800 \u200d'],
    ['not recorded, with no colon', 'not recorded'],
    ['a note with more words', 'nothing fits the people here'],
    ['two outcomes', 'recorded Q3.1\nskipped Q3.2'],
    ['the word null', 'null'],
    ['JSON', '{"kind":"recorded","question":"Q3.2"}'],
    ['a list', '[null, "recorded Q3.2"]'],
    ['a null byte in the line', 'recorded Q3.2\u0000'],
    ['bytes that are no text', Buffer.from([0xff, 0xfe, 0x72, 0x00]).toString('utf8')],
    ['an endless line', 'recorded Q3.2 '.repeat(200_000)],
  ])('reads a malformed outcome line as nothing said: %s', (_case, line) => {
    expect(outcomeFrom(line)).toBeUndefined();
  });

  it("reads each agent's own outcomes file as it wrote it, and nothing for an agent that wrote none or whose file is a folder", async () => {
    const folder = projectWithOutcomes({ 'tab-1': 'recorded Q3.1\nskipped Q3.2\n', 'tab-2': 'not recorded: Nothing was heard.\n', 'tab-4': null });

    expect(await readOutcomes(folder, SESSION, 'tab-1')).toBe('recorded Q3.1\nskipped Q3.2\n');
    expect(await readOutcomes(folder, SESSION, 'tab-2')).toBe('not recorded: Nothing was heard.\n');
    expect(await readOutcomes(folder, SESSION, 'tab-3')).toBeUndefined();
    expect(await readOutcomes(folder, SESSION, 'tab-4')).toBeUndefined();
    expect(await readOutcomes(projectWith({}), SESSION, 'tab-1')).toBeUndefined();
  });

  it('reads only the start of an endless outcomes file, so its size costs nothing', async () => {
    const folder = projectWithOutcomes({ 'tab-1': 'recorded Q3.1\n'.repeat(1_000_000) });

    const read = (await readOutcomes(folder, SESSION, 'tab-1')) ?? '';

    expect(read.startsWith('recorded Q3.1\nrecorded Q3.1\n')).toBe(true);
    expect(read.length).toBe(256 * 1024);
  });

  it.each([['../tab-1'], ['..'], ['tab-1/../tab-1'], ['a\\b'], ['tab:1'], ['tab#1'], ['tab=1'], ['[tab-1]'], ['tab-1\n'], [''], [' '], [null], [7]])(
    'reads nothing for an agent id that is no file name (%j), and never leaves the outcomes folder',
    async (agentId) => {
      const folder = projectWithOutcomes({ 'tab-1': 'recorded Q3.2\n' });
      writeFileSync(join(folder, MEETING_HOLDS_FOLDER, SESSION, 'tab-1'), 'recorded Q9.9\n');

      expect(await readOutcomes(folder, SESSION, agentId as string)).toBeUndefined();
    },
  );

  it('refuses what is no session id', async () => {
    await expect(readOutcomes(projectWithOutcomes({}), '../..', 'tab-1')).rejects.toThrow("'../..' is not a session id");
  });

  it('never reads an outcomes file as a ticket hold', async () => {
    const folder = projectWithOutcomes({ 'tab-1': 'recorded Q3.2\n' });

    expect(await readTicketHolds(folder, SESSION)).toEqual([]);
    expect(heldTicketsIn(folder, SESSION)).toEqual([]);
    expect(releaseHoldsOf(folder, 'tab-1')).toEqual([]);
  });
});

describe('reading what an agent hands over only from plain files inside the project', () => {
  const QUESTION = 'Q3.2\n2 of 3\nYes\n';
  const OUTCOMES = 'recorded Q3.2\n';
  const questionAt = (folder: string) => join(folder, MEETING_HOLDS_FOLDER, SESSION, '3', QUESTION_FILE);
  const outcomesAt = (folder: string) => join(folder, MEETING_HOLDS_FOLDER, SESSION, OUTCOMES_FOLDER, 'tab-1');

  /** What Grillo reads of the question of ticket 3, which tab-1 holds, and of tab-1's outcomes. */
  async function readBoth(folder: string): Promise<{ question: unknown; outcomes: unknown }> {
    const holds = await readTicketHolds(folder, SESSION);
    expect(holds.map(({ ticket, agentId }) => [ticket, agentId])).toEqual([[3, 'tab-1']]);
    return { question: holds[0].question, outcomes: await readOutcomes(folder, SESSION, 'tab-1') };
  }

  it('reads both from plain files', async () => {
    const folder = projectWith({ '3': 'tab-1' });
    writeFileSync(questionAt(folder), QUESTION);
    mkdirSync(dirname(outcomesAt(folder)));
    writeFileSync(outcomesAt(folder), OUTCOMES);

    expect(await readBoth(folder)).toEqual({ question: { at: 2, of: 3, code: 'Q3.2', options: ['Yes'] }, outcomes: OUTCOMES });
  });

  /** Makes something other than a plain file at `path`, standing for a file holding `text`; or nothing where the system refuses. */
  type NotAPlainFile = (folder: string, path: string, text: string) => void;
  const NOT_PLAIN_FILES: [string, NotAPlainFile][] = [
    [
      'a link to a file outside the hold folders',
      (folder, path, text) => {
        const target = join(folder, `sample-target-${relative(folder, path).split(sep).join('-')}`);
        writeFileSync(target, text);
        try {
          symlinkSync(target, path);
        } catch {
          // Windows lets only some accounts make a link to a file. Without one the path stays empty, which reads nothing either.
        }
      },
    ],
    // A named pipe, whose read would wait for a writer for good; Windows makes none in a folder.
    ...(process.platform === 'win32' ? [] : [['a named pipe', (_folder: string, path: string) => execFileSync('mkfifo', [path])] as [string, NotAPlainFile]]),
  ];

  it.each(NOT_PLAIN_FILES)('counts %s where the question or outcomes file should be as nothing said, at once', async (_what, make) => {
    const folder = projectWith({ '3': 'tab-1' });
    mkdirSync(dirname(outcomesAt(folder)));
    make(folder, questionAt(folder), QUESTION);
    make(folder, outcomesAt(folder), OUTCOMES);

    expect(await readBoth(folder)).toEqual({ question: undefined, outcomes: undefined });
  });

  it.each([
    ['the holds folder', (folder: string) => join(folder, MEETING_HOLDS_FOLDER)],
    ['the session folder', (folder: string) => join(folder, MEETING_HOLDS_FOLDER, SESSION)],
    ['the ticket folder and the outcomes folder', (folder: string) => [dirname(questionAt(folder)), dirname(outcomesAt(folder))]],
  ])('reads neither through %s linked to a folder outside the project', async (_what, linksAt) => {
    const folder = projectWith({});
    const outside = mkdtempSync(join(tmpdir(), 'grillo-holds-outside-'));
    const links = [linksAt(folder)].flat();
    try {
      for (const link of links) {
        // What the link leads to: the same layout, with both files written, rooted where the link points.
        const target = join(outside, relative(join(folder, MEETING_HOLDS_FOLDER), link));
        const throughLink = (path: string) => join(target, relative(link, path));
        mkdirSync(target, { recursive: true });
        if (questionAt(folder).startsWith(link + sep)) {
          mkdirSync(dirname(throughLink(questionAt(folder))), { recursive: true });
          writeFileSync(throughLink(join(dirname(questionAt(folder)), TAB_FILE)), 'tab-1');
          writeFileSync(throughLink(questionAt(folder)), QUESTION);
        }
        if (outcomesAt(folder).startsWith(link + sep)) {
          mkdirSync(dirname(throughLink(outcomesAt(folder))), { recursive: true });
          writeFileSync(throughLink(outcomesAt(folder)), OUTCOMES);
        }
        mkdirSync(dirname(link), { recursive: true });
        // A junction, which Windows lets any account make; elsewhere the type is ignored and a plain folder link is made.
        symlinkSync(target, link, 'junction');
      }
      if (!existsSync(join(dirname(questionAt(folder)), TAB_FILE))) writeFileSync(join(dirname(questionAt(folder)), TAB_FILE), 'tab-1');
      expect(existsSync(questionAt(folder)) && existsSync(outcomesAt(folder))).toBe(true);

      expect(await readBoth(folder)).toEqual({ question: undefined, outcomes: undefined });
    } finally {
      // Not rmSync: some Node 24 versions refuse to remove a folder link with it.
      for (const link of links) if (existsSync(link)) unlinkSync(link);
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('reading the tickets a session left with questions open', () => {
  it('reads each ticket folder under left/, lowest number first, and never a left mark as a hold', async () => {
    const folder = projectWith({ '4': 'tab-1' });
    for (const entry of ['12', '3', 'notes', '0', '07']) mkdirSync(join(folder, MEETING_HOLDS_FOLDER, SESSION, LEFT_FOLDER, entry), { recursive: true });
    writeFileSync(join(folder, MEETING_HOLDS_FOLDER, SESSION, LEFT_FOLDER, '9'), 'a file, not a mark');

    expect(await readLeftTickets(folder, SESSION)).toEqual([3, 12]);
    expect((await readTicketHolds(folder, SESSION)).map(({ ticket }) => ticket)).toEqual([4]);
    expect(releaseHoldsOf(folder, 'tab-1')).toEqual([{ session: SESSION, ticket: 4 }]);
    expect(await readLeftTickets(folder, SESSION)).toEqual([3, 12]);
  });

  it('reads none before the session left a ticket, or held one, and refuses what is no session id', async () => {
    const folder = projectWith({});

    expect(await readLeftTickets(folder, SESSION)).toEqual([]);
    expect(await readLeftTickets(folder, '2026-10-30-150000')).toEqual([]);
    await expect(readLeftTickets(folder, '../..')).rejects.toThrow("'../..' is not a session id");
  });
});

const OUTSIDE_A_SESSION = 'no-session';
const LEFT_MARKS = 'left';

/** Every folder under the holds folder, as `<session>/<entry>[/<entry>]`, sorted. */
function heldFolders(folder: string): string[] {
  const root = join(folder, MEETING_HOLDS_FOLDER);
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

function holdIn(folder: string, session: string, entry: string, tab: string | null): void {
  const hold = join(folder, MEETING_HOLDS_FOLDER, session, entry);
  mkdirSync(hold, { recursive: true });
  if (tab !== null) writeFileSync(join(hold, TAB_FILE), tab);
}

describe('letting go of the holds of a tab that stopped', () => {
  it('lets go of every ticket the tab held, in a session or outside one, and nothing any other tab holds', () => {
    const folder = projectWith({ '3': 'tab-1\n', '8': 'tab-2', '12': null, notes: 'tab-1' });
    holdIn(folder, OUTSIDE_A_SESSION, '5', 'tab-1');
    holdIn(folder, OUTSIDE_A_SESSION, '6', 'tab-3');
    holdIn(folder, SESSION, `${LEFT_MARKS}/3`, null);

    const released = releaseHoldsOf(folder, 'tab-1');

    expect(released.sort((a, b) => a.ticket - b.ticket)).toEqual([
      { session: SESSION, ticket: 3 },
      { session: OUTSIDE_A_SESSION, ticket: 5 },
    ]);
    expect(heldFolders(folder)).toEqual([
      SESSION,
      `${SESSION}/12`,
      `${SESSION}/8`,
      `${SESSION}/left`,
      `${SESSION}/left/3`,
      `${SESSION}/notes`,
      OUTSIDE_A_SESSION,
      `${OUTSIDE_A_SESSION}/6`,
    ]);
  });

  it.each([
    ['an empty tab id', ''],
    ['a blank tab id', '  \n'],
    ['a tab id with a path in it', '../tab-1'],
  ])('lets go of nothing for %s, even beside holds with an empty tab file', (_what, agentId) => {
    const folder = projectWith({ '3': '', '4': '\n', '8': 'tab-1' });

    expect(releaseHoldsOf(folder, agentId)).toEqual([]);
    expect(heldFolders(folder)).toEqual([SESSION, `${SESSION}/3`, `${SESSION}/4`, `${SESSION}/8`]);
  });

  it('lets go of nothing, and never throws, in a project folder whose holds are missing or the wrong shape', () => {
    const empty = projectWith({});
    expect(releaseHoldsOf(empty, 'tab-1')).toEqual([]);
    expect(releaseHoldsOf(join(empty, 'no-such-folder'), 'tab-1')).toEqual([]);

    const odd = projectWith({ '3': 'tab-1' });
    writeFileSync(join(odd, MEETING_HOLDS_FOLDER, 'a-file-not-a-session'), 'tab-1');
    writeFileSync(join(odd, MEETING_HOLDS_FOLDER, SESSION, '9'), 'tab-1');
    mkdirSync(join(odd, MEETING_HOLDS_FOLDER, SESSION, '10', TAB_FILE), { recursive: true });
    expect(releaseHoldsOf(odd, 'tab-1')).toEqual([{ session: SESSION, ticket: 3 }]);
    expect(heldFolders(odd)).toEqual([SESSION, `${SESSION}/10`, `${SESSION}/10/tab`]);
  });

  it('when the holds folder is itself a file, lets go of nothing', () => {
    const folder = projectWith({});
    mkdirSync(join(folder, '.git'));
    writeFileSync(join(folder, MEETING_HOLDS_FOLDER), 'tab-1');

    expect(releaseHoldsOf(folder, 'tab-1')).toEqual([]);
  });
});

describe('clearing the holds left behind when an agent starts', () => {
  /** A moment past the one-minute limit from now: every hold made in the test is then older than making one takes. */
  const later = () => Date.now() + HOLD_MAKING_LIMIT_MS + 1_000;

  it('lets go of the holds of agents not on the list, in a session and outside one, and keeps those of listed agents', () => {
    const folder = projectWith({ '3': 'tab-gone\n', '8': 'tab-1', notes: 'tab-gone' });
    holdIn(folder, OUTSIDE_A_SESSION, '5', 'tab-gone');
    holdIn(folder, OUTSIDE_A_SESSION, '6', 'tab-2');
    holdIn(folder, SESSION, `${LEFT_MARKS}/3`, null);
    mkdirSync(join(folder, MEETING_HOLDS_FOLDER, SESSION, OUTCOMES_FOLDER));
    writeFileSync(join(folder, MEETING_HOLDS_FOLDER, SESSION, OUTCOMES_FOLDER, 'tab-gone'), 'recorded Q3.1\n');

    const released = releaseLeftBehindHolds(folder, ['tab-1', 'tab-2']);

    expect(released.sort((a, b) => a.ticket - b.ticket)).toEqual([
      { session: SESSION, ticket: 3 },
      { session: OUTSIDE_A_SESSION, ticket: 5 },
    ]);
    expect(heldFolders(folder)).toEqual([
      SESSION,
      `${SESSION}/8`,
      `${SESSION}/left`,
      `${SESSION}/left/3`,
      `${SESSION}/notes`,
      `${SESSION}/outcomes`,
      OUTSIDE_A_SESSION,
      `${OUTSIDE_A_SESSION}/6`,
    ]);
  });

  it('keeps a hold being made, with no tab file yet or an empty one, for a minute, then lets go of it', () => {
    const folder = projectWith({ '3': null, '4': '' });

    expect(releaseLeftBehindHolds(folder, ['tab-1'])).toEqual([]);
    expect(heldFolders(folder)).toEqual([SESSION, `${SESSION}/3`, `${SESSION}/4`]);

    expect(releaseLeftBehindHolds(folder, ['tab-1'], { now: later() }).sort((a, b) => a.ticket - b.ticket)).toEqual([
      { session: SESSION, ticket: 3 },
      { session: SESSION, ticket: 4 },
    ]);
    expect(heldFolders(folder)).toEqual([SESSION]);
  });

  it('lets go of a hold with an empty or blank tab file, as an agent run by hand outside Grillo writes, and frees its ticket', () => {
    const folder = projectWith({ '3': '', '4': '  \n', '8': 'tab-1' });
    holdIn(folder, OUTSIDE_A_SESSION, '5', '');

    releaseLeftBehindHolds(folder, ['tab-1'], { now: later() });

    expect(heldFolders(folder)).toEqual([SESSION, `${SESSION}/8`, OUTSIDE_A_SESSION]);
    expect(heldTicketsIn(folder, SESSION)).toEqual([8]);
  });

  it('lets go of every hold that names a tab when no agent is listed, and never throws in a project with no holds or the wrong shape', () => {
    const folder = projectWith({ '3': 'tab-1', '8': 'tab-2' });
    expect(releaseLeftBehindHolds(folder, [])).toHaveLength(2);
    expect(heldFolders(folder)).toEqual([SESSION]);

    const empty = projectWith({});
    expect(releaseLeftBehindHolds(join(empty, 'no-such-folder'), [])).toEqual([]);
    mkdirSync(join(empty, '.git'));
    writeFileSync(join(empty, MEETING_HOLDS_FOLDER), 'tab-1');
    expect(releaseLeftBehindHolds(empty, [])).toEqual([]);
  });

  const agent = (id: string, folder: string): AgentInfo => ({ id, kind: 'grilling', title: 'Grilling · Own time', folder, waiting: false });

  describe('beside another Grillo on the same laptop', () => {
    // Made-up process ids: this Grillo is 1111, another one 4242.
    const OWN = 1111;
    const OTHER = 4242;
    const recordAt = (folder: string, pid: number) => join(folder, MEETING_HOLDS_FOLDER, LIVE_AGENTS_FOLDER, String(pid));

    it('keeps the holds of agents another running Grillo lists, and never reads its own record or anything but tab ids', () => {
      const folder = projectWith({ '3': 'tab-a', '4': 'tab-own-record', '5': '../tab-a', '8': 'tab-1' });
      recordLiveAgents(folder, OTHER, ['tab-a']);
      writeFileSync(recordAt(folder, OTHER), 'tab-a\n../tab-a\n\n', { flag: 'a' });
      recordLiveAgents(folder, OWN, ['tab-own-record']);

      const released = releaseLeftBehindHolds(folder, ['tab-1'], { pid: OWN, isAlive: (pid) => pid === OTHER || pid === OWN });

      expect(released.map(({ ticket }) => ticket).sort((a, b) => a - b)).toEqual([4, 5]);
      expect(heldTicketsIn(folder, SESSION)).toEqual([3, 8]);
    });

    it("lets go of the holds a Grillo that no longer runs recorded, and removes its record", () => {
      const folder = projectWith({ '3': 'tab-a' });
      recordLiveAgents(folder, OTHER, ['tab-a']);

      expect(releaseLeftBehindHolds(folder, [], { pid: OWN, isAlive: () => false })).toEqual([{ session: SESSION, ticket: 3 }]);
      expect(existsSync(recordAt(folder, OTHER))).toBe(false);
    });

    it('tells a running process from a finished one by asking the system', () => {
      const folder = projectWith({ '3': 'tab-running', '4': 'tab-finished' });
      const finished = spawnSync(process.execPath, ['--version']).pid;
      // This test's own process stands for the other Grillo that still runs.
      recordLiveAgents(folder, process.pid, ['tab-running']);
      recordLiveAgents(folder, finished, ['tab-finished']);

      expect(releaseLeftBehindHolds(folder, [], { pid: OWN })).toEqual([{ session: SESSION, ticket: 4 }]);
      expect(isProcessAlive(process.pid)).toBe(true);
      expect(isProcessAlive(finished)).toBe(false);
    });

    it("keeps this Grillo's record in step with the agents it lists in each project folder, and removes it once none runs there", () => {
      const garden = projectWith({});
      const shed = mkdtempSync(join(tmpdir(), 'grillo-holds-shed-'));
      const notAProject = mkdtempSync(join(tmpdir(), 'grillo-holds-plain-'));
      try {
        mkdirSync(join(garden, '.git'));
        mkdirSync(join(shed, '.git'));
        const listChanged = recordingLiveAgents(OWN, vi.fn());
        const read = (folder: string) => readFileSync(recordAt(folder, OWN), 'utf8');

        listChanged([agent('tab-1', garden), agent('tab-2', shed), agent('tab-3', garden), agent('tab-4', notAProject)]);
        expect([read(garden), read(shed)]).toEqual(['tab-1\ntab-3\n', 'tab-2\n']);
        // A folder that is no git project gets no `.git` folder made for the record.
        expect(readdirSync(notAProject)).toEqual([]);

        listChanged([agent('tab-1', garden)]);
        expect([read(garden), existsSync(recordAt(shed, OWN))]).toEqual(['tab-1\n', false]);

        listChanged([]);
        expect(existsSync(recordAt(garden, OWN))).toBe(false);
      } finally {
        rmSync(shed, { recursive: true, force: true });
        rmSync(notAProject, { recursive: true, force: true });
      }
    });

    it('reports a record it cannot write, and never writes through a link to a folder outside the project', () => {
      const folder = projectWith({});
      const outside = mkdtempSync(join(tmpdir(), 'grillo-holds-outside-'));
      const link = join(folder, MEETING_HOLDS_FOLDER, LIVE_AGENTS_FOLDER);
      try {
        mkdirSync(dirname(link), { recursive: true });
        // A junction, which Windows lets any account make; elsewhere the type is ignored and a plain folder link is made.
        symlinkSync(outside, link, 'junction');
        const warn = vi.fn();

        recordingLiveAgents(OWN, warn)([agent('tab-1', folder)]);

        expect(readdirSync(outside)).toEqual([]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not record its live agents'));
      } finally {
        // Not rmSync: some Node 24 versions refuse to remove a folder link with it.
        if (existsSync(link)) unlinkSync(link);
        rmSync(outside, { recursive: true, force: true });
      }
    });

    it('keeps the old record when putting the new one in its place is refused, leaves no half-written one, and says why', () => {
      const folder = projectWith({});
      mkdirSync(join(folder, '.git'));
      recordLiveAgents(folder, OWN, ['tab-1']);
      const refused = () => {
        throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
      };

      expect(() => recordLiveAgents(folder, OWN, ['tab-1', 'tab-2'], refused)).toThrow('EPERM');
      expect(readdirSync(dirname(recordAt(folder, OWN)))).toEqual([String(OWN)]);
      expect(readFileSync(recordAt(folder, OWN), 'utf8')).toBe('tab-1\n');

      // A new record left half made by a crash is no obstacle: it is made afresh, then takes the old one's place.
      writeFileSync(`${recordAt(folder, OWN)}.new`, 'tab-');
      recordLiveAgents(folder, OWN, ['tab-1', 'tab-2']);
      expect(readdirSync(dirname(recordAt(folder, OWN)))).toEqual([String(OWN)]);
      expect(readFileSync(recordAt(folder, OWN), 'utf8')).toBe('tab-1\ntab-2\n');
    });

    it('tries a record it could not write again at the next list change', () => {
      const folder = projectWith({});
      // A folder where the record goes: the new record cannot take its place.
      mkdirSync(recordAt(folder, OWN), { recursive: true });
      const warn = vi.fn();
      const listChanged = recordingLiveAgents(OWN, warn);

      listChanged([agent('tab-1', folder)]);
      expect(warn).toHaveBeenCalledTimes(1);
      rmSync(recordAt(folder, OWN), { recursive: true });
      listChanged([agent('tab-1', folder)]);

      expect(readFileSync(recordAt(folder, OWN), 'utf8')).toBe('tab-1\n');
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('reads and removes only plain files as records: a folder in a dead process id place is left alone, and the clearing goes on', () => {
      const folder = projectWith({ '3': 'tab-gone' });
      mkdirSync(join(recordAt(folder, OTHER), 'inside'), { recursive: true });

      expect(releaseLeftBehindHolds(folder, [], { pid: OWN, isAlive: () => false })).toEqual([{ session: SESSION, ticket: 3 }]);
      expect(existsSync(join(recordAt(folder, OTHER), 'inside'))).toBe(true);
    });
  });

  describe('when a link stands at .git or at the holds folder', () => {
    /** Runs `check` with `linkAt` in the project made a junction to `target`, and takes the link away after. */
    function withLink(linkAt: string, target: string, check: () => void): void {
      mkdirSync(dirname(linkAt), { recursive: true });
      // A junction, which Windows lets any account make; elsewhere the type is ignored and a plain folder link is made.
      symlinkSync(target, linkAt, 'junction');
      try {
        check();
      } finally {
        // Not rmSync: some Node 24 versions refuse to remove a folder link with it.
        unlinkSync(linkAt);
      }
    }

    it('clears nothing through a holds folder that links outside the project, and records nothing there', () => {
      const folder = projectWith({});
      const outside = mkdtempSync(join(tmpdir(), 'grillo-holds-outside-'));
      try {
        mkdirSync(join(outside, 'photos', '2019'), { recursive: true });
        writeFileSync(join(outside, 'photos', '2019', 'keep.txt'), 'made-up');
        mkdirSync(join(outside, OUTSIDE_A_SESSION, '5'), { recursive: true });
        writeFileSync(join(outside, OUTSIDE_A_SESSION, '5', TAB_FILE), 'tab-gone');

        withLink(join(folder, MEETING_HOLDS_FOLDER), outside, () => {
          expect(releaseLeftBehindHolds(folder, [], { now: later() })).toEqual([]);
          expect(() => recordLiveAgents(folder, 1111, ['tab-1'])).toThrow();
          forgetLiveAgents(folder, 1111);
        });

        expect(readdirSync(outside).sort()).toEqual([OUTSIDE_A_SESSION, 'photos']);
        expect(existsSync(join(outside, 'photos', '2019', 'keep.txt'))).toBe(true);
        expect(existsSync(join(outside, OUTSIDE_A_SESSION, '5', TAB_FILE))).toBe(true);
      } finally {
        rmSync(outside, { recursive: true, force: true });
      }
    });

    it('clears nothing in a project whose .git is a link, where no Grillo records its agents', () => {
      const folder = mkdtempSync(join(tmpdir(), 'grillo-holds-linked-git-'));
      const realGit = mkdtempSync(join(tmpdir(), 'grillo-holds-real-git-'));
      try {
        mkdirSync(join(realGit, 'meeting-holds', OUTSIDE_A_SESSION, '5'), { recursive: true });
        writeFileSync(join(realGit, 'meeting-holds', OUTSIDE_A_SESSION, '5', TAB_FILE), 'tab-b');

        withLink(join(folder, '.git'), realGit, () => {
          recordLiveAgents(folder, 4242, ['tab-b']);
          expect(releaseLeftBehindHolds(folder, [], { pid: 1111, isAlive: () => true })).toEqual([]);
        });

        expect(readdirSync(join(realGit, 'meeting-holds'))).toEqual([OUTSIDE_A_SESSION]);
        expect(existsSync(join(realGit, 'meeting-holds', OUTSIDE_A_SESSION, '5', TAB_FILE))).toBe(true);
      } finally {
        rmSync(folder, { recursive: true, force: true });
        rmSync(realGit, { recursive: true, force: true });
      }
    });
  });

  it('clears only folders shaped like the holds Grillo makes: a session or no-session folder, then a ticket number', () => {
    const folder = projectWith({ '3': 'tab-gone' });
    for (const stranger of ['photos/2019', 'live-agents/7', 'not-a-session/5', '2026-10-30/5']) {
      mkdirSync(join(folder, MEETING_HOLDS_FOLDER, stranger), { recursive: true });
      writeFileSync(join(folder, MEETING_HOLDS_FOLDER, stranger, TAB_FILE), 'tab-gone');
    }

    expect(releaseLeftBehindHolds(folder, [], { now: later() })).toEqual([{ session: SESSION, ticket: 3 }]);
    expect(heldFolders(folder)).toEqual(['2026-10-30', SESSION, '2026-10-30/5', 'live-agents', 'live-agents/7', 'not-a-session', 'not-a-session/5', 'photos', 'photos/2019']);
  });

  it('clears once the project folder of each agent that starts, before it works, with every listed agent kept', () => {
    const release = vi.fn<(folder: string, listed: readonly string[]) => void>();
    const listChanged = releasingLeftBehindHoldsOfStartedTabs(release, vi.fn());
    const stopped: AgentInfo = { ...agent('tab-0', '/made-up/garden'), state: 'stopped', exitCode: 1 };

    listChanged([stopped]);
    listChanged([stopped, agent('tab-1', '/made-up/garden')]);
    listChanged([stopped, agent('tab-1', '/made-up/garden'), agent('tab-2', '/made-up/shed'), agent('tab-3', '/made-up/shed')]);
    listChanged([stopped, agent('tab-1', '/made-up/garden'), agent('tab-2', '/made-up/shed'), agent('tab-3', '/made-up/shed')]);

    expect(release.mock.calls).toEqual([
      ['/made-up/garden', ['tab-0', 'tab-1']],
      ['/made-up/shed', ['tab-0', 'tab-1', 'tab-2', 'tab-3']],
    ]);
  });

  it('clears again when a stopped agent is started again', () => {
    const release = vi.fn<(folder: string, listed: readonly string[]) => void>();
    const listChanged = releasingLeftBehindHoldsOfStartedTabs(release, vi.fn());
    const working = agent('tab-1', '/made-up/garden');

    listChanged([working]);
    listChanged([{ ...working, state: 'stopped', exitCode: 1 }]);
    listChanged([{ ...working, state: 'working' }]);

    expect(release.mock.calls).toEqual([
      ['/made-up/garden', ['tab-1']],
      ['/made-up/garden', ['tab-1']],
    ]);
  });

  it('reports a clearing that fails and still clears the other project folders', () => {
    const warn = vi.fn();
    const release = vi.fn((folder: string) => {
      if (folder === '/made-up/garden') throw new Error('made-up disk failure');
    });
    const listChanged = releasingLeftBehindHoldsOfStartedTabs(release, warn);

    expect(() => listChanged([agent('tab-1', '/made-up/garden'), agent('tab-2', '/made-up/shed')])).not.toThrow();

    expect(release.mock.calls.map(([folder]) => folder)).toEqual(['/made-up/garden', '/made-up/shed']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('made-up disk failure'));
  });

  it('frees the ticket an agent held when Grillo crashed for the agent that starts next, and keeps the new agent own hold', async () => {
    // Grillo crashed while tab-gone held ticket 3; after a restart only tab-new is listed, and it holds ticket 8.
    const folder = projectWith({ '3': 'tab-gone', '8': 'tab-new' });
    const listChanged = releasingLeftBehindHoldsOfStartedTabs((projectFolder, listed) => releaseLeftBehindHolds(projectFolder, listed), vi.fn());

    listChanged([agent('tab-new', folder)]);

    expect((await readTicketHolds(folder, SESSION)).map(({ ticket, agentId }) => [ticket, agentId])).toEqual([[8, 'tab-new']]);
  });
});

describe('watching for tabs that stop', () => {
  const agent = (id: string, folder: string): AgentInfo => ({ id, kind: 'grilling', title: 'Grilling · Live session', folder, waiting: false });

  it('lets go once of the holds of each tab that left the list, in its own project folder', () => {
    const release = vi.fn<(folder: string, agentId: string) => void>();
    const listChanged = releasingHoldsOfStoppedTabs(release, vi.fn());

    listChanged([agent('tab-1', '/made-up/garden')]);
    listChanged([agent('tab-1', '/made-up/garden'), agent('tab-2', '/made-up/shed')]);
    listChanged([agent('tab-2', '/made-up/shed')]);
    listChanged([agent('tab-2', '/made-up/shed')]);
    listChanged([]);

    expect(release.mock.calls).toEqual([
      ['/made-up/garden', 'tab-1'],
      ['/made-up/shed', 'tab-2'],
    ]);
  });

  it('reports a release that fails and still lets go of the other stopped tabs', () => {
    const warn = vi.fn();
    const release = vi.fn((_folder: string, agentId: string) => {
      if (agentId === 'tab-1') throw new Error('made-up disk failure');
    });
    const listChanged = releasingHoldsOfStoppedTabs(release, warn);

    listChanged([agent('tab-1', '/made-up/garden'), agent('tab-2', '/made-up/garden')]);
    expect(() => listChanged([])).not.toThrow();

    expect(release.mock.calls.map(([, id]) => id)).toEqual(['tab-1', 'tab-2']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('made-up disk failure'));
  });

  it('lets go of the holds of a tab the moment it stops, although it stays listed, and again after it is started again', () => {
    const release = vi.fn<(folder: string, agentId: string) => void>();
    const listChanged = releasingHoldsOfStoppedTabs(release, vi.fn());
    const working = agent('tab-1', '/made-up/garden');
    const stopped: AgentInfo = { ...working, state: 'stopped', exitCode: 1 };

    listChanged([working]);
    listChanged([stopped]);
    expect(release.mock.calls).toEqual([['/made-up/garden', 'tab-1']]);

    listChanged([stopped]);
    listChanged([]);
    expect(release).toHaveBeenCalledTimes(1);

    listChanged([{ ...stopped, state: 'failed' }]);
    listChanged([{ ...working, state: 'working' }]);
    listChanged([stopped]);
    expect(release.mock.calls).toEqual([
      ['/made-up/garden', 'tab-1'],
      ['/made-up/garden', 'tab-1'],
    ]);
  });
});
