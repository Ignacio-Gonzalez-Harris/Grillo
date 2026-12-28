// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Answer } from '../../../../main/store/types';
import type { QuestionAtHand, SeenOutcome, SessionState } from '../../../../shared/session';
import { BEN, CARLA, ME, sampleMember, sampleTicket, SAMPLE_PROJECT } from '../../tickets/sample-list';
import type { AgentReport, LivePageMemory } from '../meeting-controller';
import { READING_ANSWER } from './answer-back';
import { CANCEL_PASTE, PASTE_TRANSCRIPT, UPLOAD_FILE } from './paste-pane';
import { createQuestionCard, type QuestionCardDeps, type QuestionCardView } from './question-card';
import {
  ANSWER_RECORDED,
  CANCEL_CHANGE,
  CHANGE_ANSWER,
  KEEP_LISTENING,
  NEXT_QUESTION,
  NEXT_TIP,
  notTranscriptFile,
  OPTIONS_NAME,
  PAUSED_REASON,
  RECORD_ANSWER,
  RECORD_NOW,
  RECORD_TIP,
  RESUME_RECORDING,
  SAVE_CHANGE,
  SAVE_TYPED,
  SKIP_QUESTION,
  SKIP_TEXT,
  SKIP_TIP,
  SOMETHING_ELSE,
  START_RECORDING,
  TRY_AGAIN,
  TYPED_ONLY_REASON,
  WHOLE_ROOM,
  WRITING_REASON,
} from './question-words';

// Made-up project, people, tickets and answers only.
const ASKED_AT = '2026-10-24T09:20:00.000Z';
const LATER = '2026-10-24T09:21:00.000Z';
const TICKET = sampleTicket(5, { domains: ['product'] }, [true, false, false]);
TICKET.questions[1] = { ...TICKET.questions[1], text: 'Can a patient cancel on the day?', why: 'A late cancellation leaves a slot empty.' };
const OPTIONS = ['Yes, up to 2 hours before', '<b>No</b>, only the clinic'];
const MEMBERS = [ME, BEN, CARLA, sampleMember('dan-example', 'Dan Example')];

function asked(patch: Partial<QuestionAtHand> = {}): QuestionAtHand {
  return { ticket: 5, at: 2, of: 3, code: 'Q5.2', options: OPTIONS, askedAt: ASKED_AT, ...patch };
}

function sessionState(patch: Partial<SessionState> = {}): SessionState {
  return {
    project: SAMPLE_PROJECT,
    id: '2026-10-24-091500',
    file: '.grillo/sessions/2026-10-24-091500.md',
    date: '2026-10-24T09:15:00.000Z',
    present: [ME.login, BEN.login, CARLA.login],
    consent: { by: ME.login, at: '2026-10-24T09:16:00.000Z' },
    recording: true,
    channels: [],
    transcript: '',
    slices: { heard: 0, transcribed: 0, silent: 0, dropped: 0 },
    recordingState: 'recording',
    recordingSince: '2026-10-24T09:16:00.000Z',
    stopReason: null,
    source: 'microphone',
    startedAt: '2026-10-24T09:16:00.000Z',
    recordedMs: 0,
    lines: [],
    lastSpeechAt: null,
    waitingSeconds: 0,
    questions: { answered: 0, skipped: 0 },
    ...patch,
  };
}

/** Two lines said for the question, 20 seconds apart. */
const TALK = [
  { kind: 'line' as const, text: 'Two hours is what the clinic asked for.', at: '2026-10-24T09:20:10.000Z' },
  { kind: 'line' as const, text: 'Fine by me.', at: '2026-10-24T09:20:30.000Z' },
];

function freshMemory(): LivePageMemory {
  return { picked: null, wholeMeeting: false, terminalOpen: false, notes: new Map(), paste: null, corrections: null, typed: '', answerFrom: null, writing: null, movedOn: null, changing: null, fromTalk: false, listed: { open: new Set(), changing: null } };
}

function report(outcome: SeenOutcome | null, readAt = LATER): AgentReport {
  return { readAt, outcome };
}

const ANSWER: Answer = {
  id: 'answer-1',
  ticket: TICKET.id,
  who: ME.login,
  when: LATER,
  sources: [],
  via: null,
  question: 'Q5.2',
  text: 'Patients may cancel up to 2 hours before.',
  answerFrom: [BEN.login],
};

function setup(patch: Partial<QuestionCardView> = {}) {
  const store = {
    getTicket: vi.fn(async () => TICKET),
    listAnswers: vi.fn(async () => [{ ...ANSWER, id: 'older', text: 'An older answer.', when: ASKED_AT }, ANSWER]),
    updateAnswer: vi.fn(async (_id: unknown, answerId: string, text: string) => ({ ...ANSWER, id: answerId, text })),
  };
  const deps = {
    store,
    record: vi.fn(),
    saveTyped: vi.fn(async () => true),
    retry: vi.fn(),
    skip: vi.fn(),
    switchTicket: vi.fn(),
    useTranscript: vi.fn(async () => true),
    failed: vi.fn(),
    resume: vi.fn(),
    startRecording: vi.fn(),
    redraw: vi.fn(() => card.update(view)),
  } satisfies QuestionCardDeps;
  const card = createQuestionCard(deps);
  let view: QuestionCardView = {
    project: SAMPLE_PROJECT,
    atHand: { ticket: TICKET, asked: asked() },
    report: null,
    state: sessionState(),
    members: MEMBERS,
    declared: ['product'],
    tickets: [TICKET],
    canAnswer: true,
    busy: false,
    writing: false,
    memory: freshMemory(),
    ...patch,
  };
  document.body.append(card.el);
  card.update(view);
  return {
    card,
    deps,
    store,
    view: () => view,
    redraw(next: Partial<QuestionCardView>) {
      view = { ...view, ...next };
      card.update(view);
    },
  };
}

afterEach(() => {
  document.body.replaceChildren();
});

const text = (node: Element | null | undefined) => node?.textContent?.trim() ?? '';
const shows = (node: Element | null) => node !== null && !(node as HTMLElement).closest('[hidden]');
const shownButtons = (scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>('button')].filter(shows);
const buttonNamed = (label: string) => shownButtons().find((candidate) => text(candidate) === label) as HTMLButtonElement;
const card = () => document.querySelector('.question-card') as HTMLElement;
const optionButtons = () => shownButtons(card().querySelector(`[aria-label="${OPTIONS_NAME}"]`) as HTMLElement).map(text);
const typedField = () => card().querySelector<HTMLTextAreaElement>('.typed > label textarea') as HTMLTextAreaElement;
const reasonWords = () => text(card().querySelector('.reason'));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function pickFrom(words: string): void {
  const chip = [...card().querySelectorAll('.from label')].find((label) => text(label) === words) as HTMLLabelElement;
  const input = chip.querySelector('input') as HTMLInputElement;
  input.checked = true;
  input.dispatchEvent(new Event('change'));
}

function typeInto(field: HTMLTextAreaElement, words: string): void {
  field.value = words;
  field.dispatchEvent(new Event('input'));
}

describe('the question card', () => {
  it("shows the question's own words, why it matters and the agent's options as large buttons, as plain text; with no options only typing and the main button", () => {
    const { redraw } = setup();

    expect(text(card().querySelector('.q-meta'))).toBe('Sample ticket 5 product · question 2 of 3 To answer');
    expect(text(card().querySelector('.question'))).toBe('Can a patient cancel on the day?');
    expect(card().getAttribute('aria-labelledby')).toBe(card().querySelector('.question')?.id);
    expect(text(card().querySelector('.question + .muted'))).toBe('Why it matters: A late cancellation leaves a slot empty.');
    // The agent's words are text: markup in an option is shown, never run.
    expect(optionButtons()).toEqual([...OPTIONS, SOMETHING_ELSE]);
    expect(card().querySelector('.opt b')).toBeNull();
    expect([...card().querySelectorAll('.from label')].map(text)).toEqual([WHOLE_ROOM, 'Ada Example', 'Ben Example', 'Carla Example']);
    expect(buttonNamed(RECORD_ANSWER).title).toBe(RECORD_TIP);
    expect(buttonNamed(SKIP_QUESTION).title).toBe(SKIP_TIP);
    // "Something else…" leads to the typed answer.
    buttonNamed(SOMETHING_ELSE).click();
    expect(document.activeElement).toBe(typedField());

    redraw({ atHand: { ticket: TICKET, asked: asked({ options: [] }) } });

    expect(optionButtons()).toEqual([]);
    expect(shows(typedField())).toBe(true);
    expect(buttonNamed(RECORD_ANSWER).disabled).toBe(false);
    // A ticket that stores no why of its own for the question falls back on the ticket's.
    redraw({ atHand: { ticket: TICKET, asked: asked({ code: 'Q5.3', at: 3 }) } });
    expect(text(card().querySelector('.question + .muted'))).toBe('Why it matters: A made-up reason.');
  });

  it.each([
    ['a made-up code', asked({ code: 'Q5.9' })],
    ['a question already answered', asked({ code: 'Q5.1', at: 1 })],
    ["another ticket's question", asked({ code: 'Q6.1' })],
  ])("treats %s as nothing said: the ticket's title and tags, no count, no question and no answer buttons", (_case, question) => {
    setup({ atHand: { ticket: TICKET, asked: question } });

    expect(text(card().querySelector('.q-meta'))).toBe('Sample ticket 5 product');
    expect(shows(card().querySelector('.question'))).toBe(false);
    expect(optionButtons()).toEqual([]);
    expect(buttonNamed(RECORD_ANSWER).disabled).toBe(false);
  });

  it('records a pressed option, as a typed answer from the person picked under "Answer from", and talk with the same choice; the whole room is nobody named', async () => {
    const { deps } = setup({ state: sessionState({ lines: TALK }) });

    buttonNamed(OPTIONS[0]).click();
    pickFrom('Ben Example');
    buttonNamed(OPTIONS[1]).click();
    buttonNamed(RECORD_ANSWER).click();
    await settle();

    expect(deps.saveTyped.mock.calls).toEqual([
      [OPTIONS[0], []],
      [OPTIONS[1], [BEN.login]],
    ]);
    expect(deps.record.mock.calls).toEqual([[[BEN.login], '00:25']]);
  });

  it('saves a typed answer and empties the field once it went; what was typed stays when it did not', async () => {
    const { deps, view } = setup();

    typeInto(typedField(), 'Up to two hours before.');
    expect(view().memory.typed).toBe('Up to two hours before.');
    deps.saveTyped.mockResolvedValueOnce(false);
    buttonNamed(SAVE_TYPED).click();
    await settle();
    expect(typedField().value).toBe('Up to two hours before.');
    buttonNamed(SAVE_TYPED).click();
    await settle();

    expect(deps.saveTyped.mock.calls).toEqual([
      ['Up to two hours before.', []],
      ['Up to two hours before.', []],
    ]);
    expect([typedField().value, view().memory.typed]).toEqual(['', '']);
  });

  it('waits in place while the agent writes the answer, then shows the answer it wrote with whose it was; "Change the answer" goes through the store and "Next question" moves on', async () => {
    const { store, redraw, view } = setup({ state: sessionState({ lines: TALK }) });
    view().memory.writing = { agent: 'tab-1', since: ASKED_AT, talk: '00:25' };
    redraw({ writing: true });

    expect(text(card().querySelector('.loading-line'))).toBe('Writing down the answer from the 00:25 that was said…');
    expect(buttonNamed(RECORD_ANSWER).disabled).toBe(true);
    expect(reasonWords()).toBe(WRITING_REASON);
    expect(optionButtons()).toEqual([...OPTIONS, SOMETHING_ELSE]);
    expect([...card().querySelectorAll<HTMLButtonElement>('.opt, .q-head button, .typed button')].filter(shows).every((control) => control.disabled)).toBe(true);
    expect([...card().querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.from input, .typed textarea')].every((control) => control.disabled)).toBe(true);

    view().memory.writing = null;
    redraw({ writing: false, report: report({ kind: 'recorded', question: 'Q5.2', at: LATER }) });
    expect(text(card().querySelector('.note.ok'))).toContain(READING_ANSWER);
    await settle();

    expect(store.listAnswers).toHaveBeenCalledWith(TICKET.id);
    expect(text(card().querySelector('.note.ok p'))).toBe(`${ANSWER_RECORDED} for question 2 · from Ben Example`);
    expect(text(card().querySelector('.answer-text'))).toBe(ANSWER.text);
    expect(document.activeElement).toBe(card().querySelector('.note.ok'));
    expect(text(card().querySelector('.q-meta .badge'))).toBe('Answered');
    expect(shows(buttonNamed(RECORD_ANSWER) ?? null)).toBe(false);
    expect(buttonNamed(NEXT_QUESTION).title).toBe(NEXT_TIP);

    buttonNamed(CHANGE_ANSWER).click();
    typeInto(card().querySelector('.note.ok textarea') as HTMLTextAreaElement, 'Patients may cancel up to 3 hours before.');
    buttonNamed(SAVE_CHANGE).click();
    await settle();
    expect(store.updateAnswer).toHaveBeenCalledWith(TICKET.id, ANSWER.id, 'Patients may cancel up to 3 hours before.');
    expect(text(card().querySelector('.answer-text'))).toBe('Patients may cancel up to 3 hours before.');
    // The pressed button is gone, so the keyboard lands back on "Change the answer", never on the page itself.
    expect(document.activeElement).toBe(buttonNamed(CHANGE_ANSWER));
    buttonNamed(CHANGE_ANSWER).click();
    buttonNamed(CANCEL_CHANGE).click();
    expect(document.activeElement).toBe(buttonNamed(CHANGE_ANSWER));

    buttonNamed(NEXT_QUESTION).click();
    expect(view().memory.movedOn).toBe(LATER);
    expect(shows(card().querySelector('.note.ok'))).toBe(false);
    expect(buttonNamed(RECORD_ANSWER).disabled).toBe(false);
  });

  it('a new answer takes the keyboard only from the card or from nowhere, never from someone typing elsewhere on the page', () => {
    const { redraw } = setup();
    const elsewhere = document.createElement('textarea');
    document.body.append(elsewhere);
    elsewhere.focus();

    redraw({ report: report({ kind: 'recorded', question: 'Q5.2', at: LATER }) });
    expect(document.activeElement).toBe(elsewhere);

    buttonNamed(NEXT_QUESTION).focus();
    redraw({ report: report({ kind: 'recorded', question: 'Q5.2', at: '2026-10-24T09:22:00.000Z' }) });
    expect(document.activeElement).toBe(card().querySelector('.note.ok'));
  });

  it('puts the answer away by itself once the agent asks a question after it; one older than the question in hand never shows', () => {
    const { redraw } = setup({ report: report({ kind: 'recorded', question: 'Q5.2', at: ASKED_AT }) });
    expect(shows(card().querySelector('.note.ok'))).toBe(true);

    redraw({ atHand: { ticket: TICKET, asked: asked({ code: 'Q5.3', at: 3, askedAt: LATER }) } });

    expect(shows(card().querySelector('.note.ok'))).toBe(false);
    expect(text(card().querySelector('.question'))).toBe('Made-up question 3?');
  });

  it('shows why an answer was not written with "Try again with the same words" after a record from what was said, never after a typed one, and every control still works', () => {
    const failed = report({ kind: 'not-recorded', reason: 'it heard <i>two</i> answers and no decision.', at: LATER });
    const { deps, redraw } = setup({ report: failed, memory: { ...freshMemory(), fromTalk: true } });

    expect(text(card().querySelector('.error-card .error-title'))).toBe('ProblemThe agent could not write down an answer: it heard <i>two</i> answers and no decision.');
    expect(card().querySelector('.error-card i')).toBeNull();
    buttonNamed(TRY_AGAIN).click();
    expect(deps.retry).toHaveBeenCalledTimes(1);
    expect([buttonNamed(RECORD_ANSWER).disabled, buttonNamed(OPTIONS[0]).disabled, typedField().disabled]).toEqual([false, false, false]);

    // A typed answer or a pressed option has no words heard to send again: the advice stays, the button does not.
    redraw({ memory: { ...freshMemory(), fromTalk: false } });
    expect(shows(card().querySelector('.error-card'))).toBe(true);
    expect(buttonNamed(TRY_AGAIN)).toBeUndefined();
  });

  it('while Grillo is behind reads "Catching up… 15 s" and comes back by itself; "Record now anyway" records at once', () => {
    const { deps, redraw } = setup({ state: sessionState({ waitingSeconds: 15, lines: TALK }) });

    const main = card().querySelector('.record-btn') as HTMLButtonElement;
    expect([text(main), main.disabled]).toEqual(['Catching up… 15 s', true]);
    expect(reasonWords()).toBe(`Grillo is still writing down the last 15 seconds. The button comes back by itself. ${RECORD_NOW}: the last 15 seconds may be missing.`);
    buttonNamed(RECORD_NOW).click();
    expect(deps.record.mock.calls).toEqual([[[], '00:25']]);

    redraw({ state: sessionState({ waitingSeconds: 0, lines: TALK }) });
    expect([text(main), main.disabled, shows(card().querySelector('.reason'))]).toEqual([RECORD_ANSWER, false, false]);
  });

  it.each([
    ['paused', sessionState({ recordingState: 'paused', recording: false }), PAUSED_REASON, RESUME_RECORDING, 'resume'],
    [
      'stopped by itself',
      sessionState({ recordingState: 'stopped', recording: false, recordingSince: '2026-10-24T09:21:00.000Z', stopReason: 'microphone' }),
      'The recording stopped at',
      RESUME_RECORDING,
      'resume',
    ],
    ['typed answers only', sessionState({ recordingState: 'not-started', recording: false, consent: null }), TYPED_ONLY_REASON, START_RECORDING, 'startRecording'],
  ] as const)('%s: the main button is off and keeps its place, names its reason with the one button that fixes it; typing and the options still work', (_case, state, why, fix, call) => {
    const { deps } = setup({ state });

    const main = card().querySelector('.record-btn') as HTMLButtonElement;
    expect([text(main), main.disabled, main.getAttribute('aria-describedby')]).toEqual([RECORD_ANSWER, true, card().querySelector('.reason')?.id]);
    expect(reasonWords().startsWith(why)).toBe(true);
    expect(shownButtons(card().querySelector('.reason') as HTMLElement).map(text)).toEqual([fix]);
    expect(card().querySelector('.listening')?.closest('[hidden]')).not.toBeNull();
    buttonNamed(fix).click();
    expect(deps[call]).toHaveBeenCalledTimes(1);
    expect([buttonNamed(OPTIONS[0]).disabled, typedField().disabled]).toEqual([false, false]);
  });

  it('says why the recording stopped by itself in words', () => {
    setup({ state: sessionState({ recordingState: 'stopped', recording: false, recordingSince: '2026-10-24T09:21:00.000Z', stopReason: 'call' }) });

    expect(reasonWords()).toMatch(/^The recording stopped at \d\d:\d\d because the call’s sound stopped, and nothing is being recorded\./);
  });

  it('skips at once with nothing said for the question; with words heard it asks first, and "Keep listening" keeps the question', () => {
    const { deps, redraw } = setup();

    buttonNamed(SKIP_QUESTION).click();
    expect(deps.skip).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.modal')).toBeNull();

    redraw({ state: sessionState({ lines: TALK }) });
    buttonNamed(SKIP_QUESTION).click();
    const box = document.querySelector('.modal') as HTMLElement;
    expect([text(box.querySelector('h3')), text(box.querySelector('p'))]).toEqual(['Skip without recording the 00:25 just said?', SKIP_TEXT]);
    (shownButtons(box).find((candidate) => text(candidate) === KEEP_LISTENING) as HTMLButtonElement).click();
    expect(deps.skip).toHaveBeenCalledTimes(1);

    buttonNamed(SKIP_QUESTION).click();
    (shownButtons(document.querySelector('.modal') as HTMLElement).find((candidate) => text(candidate) === SKIP_QUESTION) as HTMLButtonElement).click();
    expect(deps.skip).toHaveBeenCalledTimes(2);
  });

  it('takes a transcript from a text file and refuses a file of another kind with a plain sentence', async () => {
    const { deps } = setup();
    buttonNamed(PASTE_TRANSCRIPT).click();
    const file = card().querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
    const choose = (chosen: File) => {
      Object.defineProperty(file, 'files', { value: [chosen], configurable: true });
      file.dispatchEvent(new Event('change'));
    };
    expect(file.accept).toBe('.txt,.md,.vtt,.srt,text/plain');
    expect(shows(buttonNamed(UPLOAD_FILE))).toBe(true);

    choose(new File(['not a transcript'], 'sample-slides.pdf'));
    await settle();
    expect(deps.failed).toHaveBeenCalledWith(notTranscriptFile('sample-slides.pdf'));
    expect((card().querySelector('.paste-pane textarea') as HTMLTextAreaElement).value).toBe('');

    choose(new File(['WEBVTT\n\nAda: up to two hours before.'], 'sample-call.VTT'));
    await vi.waitFor(() => expect((card().querySelector('.paste-pane textarea') as HTMLTextAreaElement).value).toBe('WEBVTT\n\nAda: up to two hours before.'));
    expect(deps.failed).toHaveBeenCalledTimes(1);
    buttonNamed(CANCEL_PASTE).click();
  });
});
