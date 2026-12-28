/**
 * The get-ready checklist (prototype `screen-meeting`, states get-ready, get-ready-sound, model-downloading,
 * model-failed, get-ready-consent, get-ready-consent-public, get-ready-start and starting): four steps that fill the
 * Meeting page after "Start a meeting", before anything is asked or recorded. 1 who is here, 2 sound, 3 the line read
 * aloud with "Everyone here agreed", 4 start. Recording cannot start before the tick: step 4 opens only after it, its
 * button asks for it again, and main refuses a recording without it.
 *
 * The sound check of step 2 runs on the meeting controller's one capture, the same one the recording uses, so it never
 * runs beside a recording; it sends no sound to main. Once the meeting begins, the page waits for the meeting agent
 * and then opens its tab, where today's meeting panel takes over in the state the steps set.
 */
import './get-ready.css';
import type { Member, Ticket } from '../../../../main/store/types';
import type { AgentId, AgentInfo } from '../../../../shared/agents';
import type { CaptureSource, InputDevice } from '../../../../shared/audio';
import type { GrilloApi } from '../../../../shared/ipc';
import type { SessionState } from '../../../../shared/session';
import { createSessionClient } from '../../../../shared/session-ipc';
import { AGENT_SCREEN } from '../../../app/navigation';
import type { ScreenParams } from '../../../app/screens';
import { badge, button, errorCard, loadingLine, pageTitle, radioCards } from '../../../theme/components';
import { copyButton } from '../../../theme/copy-button';
import { el, messageOf, note, subjectTags, type Content } from '../../map/view';
import type { MeetingController } from '../meeting-controller';
import { CONSENT_LABEL, PUBLIC_WARNING, readAloud } from './consent';
import { fitPhrase, fitWords, ticketsForPeople } from './fitting';
import { leaveGetReady, updateGetReady, type GetReady, type GetReadyFacts } from './progress';
import { megabytes, type SpeechToText } from './speech-to-text';
import { back, canOpen, change, finish, STEP_NUMBERS, type StepNumber } from './steps';

export const GET_READY_TITLE = 'Get ready for the meeting';
export const GET_READY_SUB = 'Four short steps. Nothing is recorded before step 4.';
export const NOT_NOW = 'Not now';
export const CONTINUE_TO = { 1: 'Continue to Sound', 2: 'Continue to Read aloud', 3: 'Continue to Start' } as const;
export const BACK = 'Back';
export const CHANGE = 'Change';
export const BEGIN_TYPED = 'Begin without recording (typed answers only)';
export const BEGIN_WITHOUT = 'Begin without recording';
export const START_RECORDING = 'Start recording and begin';
export const TRY_AGAIN = 'Try again';
export const SOMEONE_DISAGREES = 'Someone does not agree';
export const DO_NOT_RECORD = 'Do not record. You can run the meeting with typed answers.';
export const TICK_FIRST = 'Tick “Everyone here agreed” to go on.';
export const SPEECH_FIRST = 'Recording can start once speech-to-text is ready. You can begin now and type the answers.';
export const SAY_SOMETHING = 'Say something to test.';
export const READY_LINE = 'Speech-to-text is ready on this laptop.';
export const DOWNLOAD_HINT = 'One time on this laptop. You can go on to the next step while it downloads; recording can start when it is ready.';
export const DOWNLOAD_FAILED = 'Speech-to-text could not be downloaded, so this meeting cannot be recorded yet.';
export const AGENT_GETTING_READY = 'Getting the meeting agent ready…';
/** Shown after "Not now" or "← Meeting" until what the steps started has ended: nothing can start meanwhile. */
export const ENDING_TITLE = 'Ending the meeting';
export const ENDING_LINE = 'Ending the meeting and stopping its meeting agent…';
export const OPEN_AGENT = 'Open the meeting agent';
const WHERE_IT_GOES = 'Sound is turned into text on this laptop and the sound is not kept. The text is saved in the project for its members.';
const PEOPLE_HINT =
  'Who is here is used only to pick the tickets, and you can change it at any time. Guests without Grillo are not listed; the line you read aloud covers them too.';
const START_TEXT =
  'Recording starts when you press the button, and the first question appears. Share this window with the room: on a projector, or as a screen share on the call.';
const STEP_NAMES: Record<StepNumber, string> = { 1: 'Who is here', 2: 'Sound', 3: 'Read aloud', 4: 'Start' };
/** What a step says while it waits for the ones before it, and while it is open. */
const WAITING_LINES: Record<StepNumber, string> = {
  1: 'Used to pick the tickets that fit the people in the meeting.',
  2: 'Choose where the people are and test the sound.',
  3: 'Read one line aloud so that everyone can agree.',
  4: 'Start recording and get the first question.',
};
const OPEN_LINES: Record<StepNumber, string> = {
  1: WAITING_LINES[1],
  2: 'Check that Grillo can hear the meeting.',
  3: 'Everyone must agree before anything is recorded.',
  4: 'Ready when you are.',
};
/** Where the people are, each with one true line. */
export const SOURCES: ReadonlyArray<{ source: CaptureSource; title: string; text: string }> = [
  { source: 'microphone', title: 'People in this room', text: 'Uses this laptop’s microphone.' },
  { source: 'call', title: 'People on a call', text: 'Records what your speakers play. Your own voice is not recorded: type your own answers.' },
];
const DEFAULT_MICROPHONE = 'System default microphone';
/** The bars of the sound level, lit from the left. */
export const LEVEL_BARS = 8;
/** At or above this level the meter says Grillo hears something. */
export const HEARD_LEVEL = 0.1;
/** The tickets "Up next" names while the agent gets ready; the rest are counted. */
const UP_NEXT = 3;
const TAG_COLOURS = 4;

export interface GetReadyViewDeps {
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
  controller: MeetingController;
  /** The agent tabs as the shell last listed them. */
  tabs(): readonly AgentInfo[];
  /** Draws the page again. */
  redraw(): void;
}

export interface GetReadyView {
  /** The page's parts for the checklist under way. */
  draw(progress: GetReady): HTMLElement[];
  /** The page shows no checklist: a sound check still running stops. */
  idle(): void;
  dispose(): void;
}

const pad = (value: number) => String(value).padStart(2, '0');
const sameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** "10:02", the laptop's time of an ISO moment. */
function timeOf(moment: string): string {
  const at = new Date(moment);
  return Number.isNaN(at.getTime()) ? '' : `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** A member by their name from GitHub, else their GitHub name. */
function fullName(member: Member): string {
  return member.name?.trim() || member.login;
}

/** A member as the summary lines name them: their first name. */
function firstName(member: Member): string {
  return fullName(member).split(/\s+/)[0] ?? member.login;
}

/** "Ana", "Ana and Ben", "Ana, Ben and Carla". */
function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function nameOfLogin(login: string, members: readonly Member[]): string {
  const member = members.find((candidate) => sameLogin(candidate.login, login));
  return member === undefined ? login : fullName(member);
}

/** "Ana Reyes ticked “Everyone here agreed” at 10:02". */
function tickedLine(consent: { by: string; at: string }, members: readonly Member[]): string {
  return `${nameOfLogin(consent.by, members)} ticked “${CONSENT_LABEL}” at ${timeOf(consent.at)}`;
}

function speechSummary(speech: SpeechToText): string {
  if (speech.status === 'ready') return 'speech-to-text is ready';
  if (speech.status === 'failed') return 'speech-to-text could not be downloaded';
  return 'speech-to-text is getting ready';
}

export function createGetReadyView(deps: GetReadyViewDeps): GetReadyView {
  const { grillo, controller } = deps;
  const session = createSessionClient(grillo);
  let busy = false;
  let disposed = false;
  let message: string | null = null;
  /** Who is here while a change of it is being saved. */
  let pendingPresent: string[] | null = null;
  let devices: { list: InputDevice[]; selected: string | null } | null = null;
  let readingDevices = false;
  /** The sound check being opened or closed, so no second one is asked for meanwhile. */
  let soundBusy = false;
  /** The source the sound check last failed on, and why: it is not tried again on its own. */
  let soundFailed: { source: CaptureSource; message: string } | null = null;
  let level: HTMLElement | null = null;
  let lastLevel = 0;

  /** Stops following the level; set once step 2 first shows the meter. */
  let stopLevels: (() => void) | null = null;
  /** The speech-to-text tracker the page redraws for, and how to stop following it. */
  let watched: { speech: GetReady['speech']; stop: () => void } | null = null;
  /** The checklist whose steps close because its agent is ready: once is enough. */
  let closing: GetReady['speech'] | null = null;

  function followLevels(): void {
    stopLevels ??= controller.onLevel((next) => {
      lastLevel = next;
      if (level !== null) showLevel(level, next);
    });
  }

  function followSpeech(progress: GetReady): void {
    if (watched?.speech === progress.speech) return;
    watched?.stop();
    watched = { speech: progress.speech, stop: progress.speech.onChange(() => deps.redraw()) };
  }

  function showLevel(meter: HTMLElement, value: number): void {
    const lit = Math.round(Math.min(1, Math.max(0, value)) * LEVEL_BARS);
    [...meter.children].forEach((bar, at) => bar.classList.toggle('on', at < lit));
    meter.setAttribute('aria-label', value >= HEARD_LEVEL ? 'Sound level: Grillo hears you' : 'Sound level: nothing heard yet');
  }

  function levelMeter(): HTMLElement {
    followLevels();
    const meter = el('span', 'level large', Array.from({ length: LEVEL_BARS }, () => el('span', '')));
    meter.setAttribute('role', 'img');
    showLevel(meter, lastLevel);
    level = meter;
    return meter;
  }

  // ---------- Acting ----------
  async function act(work: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    message = null;
    deps.redraw();
    try {
      await work();
    } catch (error) {
      message = messageOf(error);
    } finally {
      busy = false;
      deps.redraw();
    }
  }

  function move(progress: GetReady, steps: GetReady['steps']): void {
    message = null;
    updateGetReady(controller, progress, () => ({ steps }));
    // Step 2 makes sure speech-to-text is here each time it opens; a download already running is joined, never doubled.
    if (steps.open === 2 && progress.steps.open !== 2) progress.speech.ensure();
  }

  function stateOf(progress: GetReady): SessionState | null {
    const state = controller.state();
    return progress.setup.status === 'ready' && state !== null && state.id === progress.setup.sessionId ? state : null;
  }

  function presentOf(progress: GetReady): string[] {
    return pendingPresent ?? stateOf(progress)?.present ?? [];
  }

  function tick(progress: GetReady, login: string, on: boolean): void {
    const before = presentOf(progress);
    const members = progress.setup.status === 'ready' ? progress.setup.facts.members : [];
    const isHere = (member: Member) => (sameLogin(member.login, login) ? on : before.some((other) => sameLogin(other, member.login)));
    // In the order of the members file, as the meeting panel keeps it.
    const next = members.filter(isHere).map((member) => member.login);
    pendingPresent = next;
    void act(async () => {
      try {
        await session.setPresent(next);
        // An agent already told the meeting hears every change of who is here; one not yet told hears it with the meeting.
        const told = controller.agents.of(progress.project).filter((id) => controller.agents.greeted(id));
        await Promise.all(told.map((id) => session.typePresent(id, next)));
      } finally {
        pendingPresent = null;
      }
    });
  }

  function pickSource(progress: GetReady, source: CaptureSource): void {
    if (stateOf(progress)?.source === source) return;
    soundFailed = null;
    void act(() => session.setSource(source));
  }

  function pickMicrophone(deviceId: string | null): void {
    soundFailed = null;
    void act(async () => {
      const moved = await controller.selectInputDevice(deviceId);
      if (devices !== null) devices = { ...devices, selected: deviceId };
      if (moved !== undefined && !moved.ok) soundFailed = { source: 'microphone', message: moved.message };
    });
  }

  function tickConsent(facts: GetReadyFacts): void {
    void act(() => session.tickConsent(facts.host.login));
  }

  function notNow(progress: GetReady): void {
    // Steps opened on a meeting under way only close: the meeting goes on as it was.
    if (progress.joined) {
      void act(async () => {
        try {
          await controller.stopSoundCheck();
        } finally {
          if (controller.getReady()?.speech === progress.speech) controller.setGetReady(null);
        }
      });
      return;
    }
    void act(async () => {
      // The set-up may still be starting the meeting and its agent, or have failed after the meeting started. The
      // checklist stays, saying that it ends, until all of that has ended, so no new start can come in between.
      const leaving = leaveGetReady(progress, { grillo, controller });
      deps.redraw();
      const outcomes = await Promise.allSettled([leaving, controller.stopSoundCheck()]);
      if (controller.getReady()?.speech === progress.speech) controller.setGetReady(null);
      for (const outcome of outcomes) if (outcome.status === 'rejected') throw outcome.reason;
    });
  }

  /** The meeting begins: with recording only after the consent tick and with speech-to-text ready, else typed answers only. */
  function begin(progress: GetReady, recording: boolean): void {
    void act(async () => {
      await controller.stopSoundCheck();
      // Steps opened on a meeting that records already ("Change who is here") start no second capture.
      if (recording && controller.capturing() === null) {
        const state = stateOf(progress);
        if (state === null || state.consent === null) throw new Error(TICK_FIRST);
        if (progress.speech.state().status !== 'ready') throw new Error(SPEECH_FIRST);
        // Main refuses this too without the tick ('no-consent').
        await session.resume();
        const started = await controller.startCapture(state.source, session);
        if (!started.ok) {
          // No sound arrives from the chosen source: to the meeting, a recording that stopped by itself.
          await session.captureStopped(state.source);
          throw new Error(started.message);
        }
      }
      updateGetReady(controller, progress, () => ({ begun: { recording } }));
    });
  }

  // ---------- The sound check, while step 2 is open ----------
  function syncSoundCheck(progress: GetReady | null): void {
    if (soundBusy) return;
    const state = progress === null ? null : stateOf(progress);
    const wanted = !disposed && progress !== null && progress.begun === null && progress.steps.open === 2 && state !== null && state.recordingState === 'not-started';
    const source = state?.source ?? null;
    const checking = controller.soundChecking();
    if (wanted && source !== null && checking === source) return;
    if (wanted && source !== null && soundFailed?.source === source) return;
    if (!wanted && checking === null) return;
    soundBusy = true;
    void (async () => {
      try {
        await controller.stopSoundCheck();
        if (!wanted || source === null) return;
        const started = await controller.startSoundCheck(source);
        if (!started.ok) soundFailed = { source, message: started.message };
      } catch (error) {
        if (source !== null) soundFailed = { source, message: messageOf(error) };
      } finally {
        soundBusy = false;
        // The page went away while the sound check opened: it closes again, so no microphone stays open.
        if (disposed) void controller.stopSoundCheck();
        else deps.redraw();
      }
    })();
  }

  function readDevices(): void {
    if (devices !== null || readingDevices) return;
    readingDevices = true;
    Promise.all([controller.listInputDevices(), controller.selectedInputDevice()]).then(
      ([list, selected]) => {
        devices = { list, selected };
        deps.redraw();
      },
      (error: unknown) => console.warn('Grillo could not list the microphones; step 2 offers the system default only.', error),
    );
  }

  // ---------- Drawing the steps ----------
  function memberRow(member: Member, present: readonly string[], facts: GetReadyFacts, declared: readonly string[]): HTMLElement {
    const box = el('input', '');
    box.type = 'checkbox';
    const invited = member.status === 'invited';
    box.checked = !invited && present.some((login) => sameLogin(login, member.login));
    box.disabled = busy || invited;
    box.addEventListener('change', () => tickFor(member.login, box.checked));
    const name = el('span', '', [fullName(member)]);
    name.title = `GitHub name: ${member.login}`;
    const tags = member.domains.map((domain) => el('span', `tag d${(declared.indexOf(domain) % TAG_COLOURS) + 1}`, [domain]));
    const isHost = sameLogin(member.login, facts.host.login);
    const row = el('li', '', [el('label', 'check grow', [box, ' ', name]), ...tags, ...(isHost ? [badge('Host', 'info')] : [])]);
    if (invited) {
      const why = el('p', 'reason full', [`${firstName(member)} has not joined the project yet. ${firstName(member)} can be ticked after joining.`]);
      why.id = `get-ready-invited-${member.login}`;
      box.setAttribute('aria-describedby', why.id);
      row.append(badge('Invited'), why);
    }
    return row;
  }

  /** Set on each draw: the checklist the member rows tick in. */
  let tickFor: (login: string, on: boolean) => void = () => undefined;

  function whoIsHere(progress: GetReady): HTMLElement[] {
    const { setup } = progress;
    if (setup.status === 'starting') return [loadingLine('Reading the project and starting the meeting agent…'), actions([], notNowButton(progress))];
    if (setup.status === 'failed') return [note(setup.message, 'err'), actions([], notNowButton(progress))];
    const { facts } = setup;
    const present = presentOf(progress);
    tickFor = (login, on) => tick(progress, login, on);
    const declared = [...new Set(facts.members.flatMap((member) => member.domains))];
    const tickedCount = facts.members.filter((member) => member.status !== 'invited' && present.some((login) => sameLogin(login, member.login))).length;
    const counts = fitWords(ticketsForPeople(facts.tickets, facts.members, present));
    return [
      el('fieldset', '', [
        el('legend', '', [`Tick everyone who is in the room or on the call (${tickedCount} of ${facts.members.length})`]),
        el('ul', 'rows members', facts.members.map((member) => memberRow(member, present, facts, declared))),
      ]),
      el('p', 'm0 fit-counts', [el('strong', '', [counts.lead]), ...(counts.rest === '' ? [] : [` ${counts.rest}`])]),
      el('p', 'muted m0', [PEOPLE_HINT]),
      actions([continueButton(progress, 1)], notNowButton(progress)),
    ];
  }

  function speechPart(progress: GetReady): HTMLElement {
    const speech = progress.speech.state();
    if (speech.status === 'ready') return el('p', 'm0', [badge('Ready', 'ok'), ` ${READY_LINE}`]);
    if (speech.status === 'failed') {
      const reached = speech.receivedBytes !== null && speech.totalBytes !== null ? megabytes(speech.receivedBytes, speech.totalBytes) : null;
      const where = reached === null ? 'The download did not get going.' : `The download stopped at ${reached}.`;
      const details = `speech-to-text download failed${reached === null ? '' : ` at ${reached}`}\n${speech.message}`;
      return errorCard({
        happened: DOWNLOAD_FAILED,
        advice: `${where} Check the connection, then try again. You can also begin now and type the answers.`,
        recovery: button(TRY_AGAIN, { variant: 'primary', disabled: busy, onClick: () => progress.speech.ensure() }),
        technicalDetails: details,
        copyDetails: copyButton('Copy', () => details).root,
      });
    }
    const known = speech.status === 'getting-ready' && speech.receivedBytes !== null && speech.totalBytes !== null;
    const bar = el('progress', 'progress');
    bar.max = 100;
    if (known) {
      const percent = Math.floor(((speech.receivedBytes ?? 0) * 100) / (speech.totalBytes ?? 1));
      bar.value = percent;
      bar.textContent = `${percent}%`;
    }
    const words = known ? `Getting speech-to-text ready · ${megabytes(speech.receivedBytes ?? 0, speech.totalBytes ?? 0)}` : 'Getting speech-to-text ready…';
    const part = el('div', 'stack', [el('label', 'field', [words, bar]), el('p', 'muted m0', [DOWNLOAD_HINT])]);
    part.setAttribute('role', 'status');
    return part;
  }

  function microphonePicker(): HTMLElement {
    readDevices();
    const picker = el('select', '');
    picker.id = 'get-ready-microphone';
    const system = el('option', '', [DEFAULT_MICROPHONE]);
    system.value = '';
    picker.append(system, ...(devices?.list ?? []).map(({ deviceId, label }) => Object.assign(el('option', '', [label]), { value: deviceId })));
    picker.value = devices?.selected ?? '';
    picker.disabled = busy;
    picker.addEventListener('change', () => pickMicrophone(picker.value === '' ? null : picker.value));
    const label = el('label', 'field', ['Microphone', picker]);
    label.htmlFor = picker.id;
    return label;
  }

  function sound(progress: GetReady): HTMLElement[] {
    // A checklist restored with step 2 open has not asked yet.
    if (progress.speech.state().status === 'unknown') queueMicrotask(() => progress.speech.ensure());
    const source = stateOf(progress)?.source ?? 'microphone';
    const { root: where, inputs } = radioCards({
      legend: 'Where are the people?',
      name: 'get-ready-source',
      choices: SOURCES.map((choice) => ({ value: choice.source, title: choice.title, text: choice.text, checked: choice.source === source })),
      onChange: (value) => pickSource(progress, value === 'call' ? 'call' : 'microphone'),
    });
    for (const input of inputs) input.disabled = busy;
    const test = el('div', 'sound-test', [levelMeter(), el('p', 'm0', [el('strong', '', [SAY_SOMETHING]), ' Nothing is kept yet. Grillo understands spoken English only.'])]);
    const speech = progress.speech.state().status;
    const typed = speech === 'ready' ? [] : [button(BEGIN_TYPED, { disabled: busy, onClick: () => begin(progress, false) })];
    const onward = speech === 'failed' ? [] : [continueButton(progress, 2)];
    return [
      where,
      ...(source === 'microphone' ? [microphonePicker()] : []),
      test,
      ...(soundFailed !== null && soundFailed.source === source ? [note(soundFailed.message, 'err')] : []),
      speechPart(progress),
      el('p', 'muted m0', [WHERE_IT_GOES]),
      actions([...typed, ...onward], backButton(progress)),
    ];
  }

  function readAloudStep(progress: GetReady, facts: GetReadyFacts): HTMLElement[] {
    const consent = stateOf(progress)?.consent ?? null;
    const box = el('input', '');
    box.type = 'checkbox';
    box.checked = consent !== null;
    // Ticked once and for good: nothing withdraws it.
    box.disabled = busy || consent !== null;
    box.addEventListener('change', () => {
      if (box.checked) tickConsent(facts);
    });
    const onward = continueButton(progress, 3);
    onward.disabled = busy || consent === null;
    const why = el('p', 'reason', [TICK_FIRST]);
    why.id = 'get-ready-consent-why';
    if (consent === null) onward.setAttribute('aria-describedby', why.id);
    const disagree = el('details', 'disagree', [
      el('summary', '', [SOMEONE_DISAGREES]),
      el('p', 'm0', [DO_NOT_RECORD]),
      button(BEGIN_WITHOUT, { disabled: busy, onClick: () => begin(progress, false) }),
    ]);
    const publicWarning = el('div', 'note warn', [el('p', 'm0', [badge('Public project', 'warn'), ' ', el('strong', '', [PUBLIC_WARNING])])]);
    const publicLine = facts.isPublic ? ' Because this project is public, anyone on the internet can read it.' : '';
    return [
      ...(facts.isPublic ? [publicWarning] : []),
      el('p', 'm0 strong', ['Read this aloud to everyone:']),
      el('p', 'read-aloud', [readAloud(facts.isPublic)]),
      el('p', 'muted m0', [`${WHERE_IT_GOES}${publicLine} Guests who do not use Grillo are covered by this line too.`]),
      disagree,
      el('label', 'check', [box, ` ${CONSENT_LABEL}`]),
      ...(consent === null ? [] : [el('p', 'muted m0', [`${tickedLine(consent, facts.members)}.`])]),
      actions([onward], backButton(progress)),
      ...(consent === null ? [why] : []),
    ];
  }

  function startStep(progress: GetReady): HTMLElement[] {
    const consent = stateOf(progress)?.consent ?? null;
    const speechReady = progress.speech.state().status === 'ready';
    const start = button(START_RECORDING, { variant: 'primary', disabled: busy || consent === null || !speechReady, onClick: () => begin(progress, true) });
    const why = consent === null ? TICK_FIRST : speechReady ? null : SPEECH_FIRST;
    const reason = el('p', 'reason', why === null ? [] : [why]);
    reason.id = 'get-ready-start-why';
    if (why !== null) start.setAttribute('aria-describedby', reason.id);
    return [
      el('p', 'm0', [START_TEXT]),
      actions([button(BEGIN_TYPED, { disabled: busy, onClick: () => begin(progress, false) }), start], backButton(progress)),
      ...(why === null ? [] : [reason]),
    ];
  }

  function actions(buttons: HTMLElement[], start: HTMLElement): HTMLElement {
    start.classList.add('start');
    return el('div', 'actions', [start, ...buttons]);
  }

  function notNowButton(progress: GetReady): HTMLButtonElement {
    return button(NOT_NOW, { disabled: busy, onClick: () => notNow(progress) });
  }

  function backButton(progress: GetReady): HTMLButtonElement {
    return button(BACK, { disabled: busy, onClick: () => move(progress, back(progress.steps)) });
  }

  function continueButton(progress: GetReady, step: 1 | 2 | 3): HTMLButtonElement {
    const ready = progress.setup.status === 'ready';
    return button(CONTINUE_TO[step], { variant: 'primary', disabled: busy || !ready, onClick: () => move(progress, finish(progress.steps)) });
  }

  /** The one-line summary of a done step. */
  function summary(progress: GetReady, step: StepNumber, facts: GetReadyFacts): string {
    const state = stateOf(progress);
    if (step === 1) {
      const present = presentOf(progress);
      const here = facts.members.filter((member) => present.some((login) => sameLogin(login, member.login)));
      const fit = ticketsForPeople(facts.tickets, facts.members, present).fit.length;
      return `${here.length === 0 ? 'Nobody is ticked' : listed(here.map(firstName))} · ${fitPhrase(fit)} them`;
    }
    if (step === 2) {
      const source = state?.source ?? 'microphone';
      const where = SOURCES.find((choice) => choice.source === source)?.title ?? '';
      const microphone = devices?.list.find(({ deviceId }) => deviceId === devices?.selected)?.label ?? DEFAULT_MICROPHONE;
      return [where, ...(source === 'microphone' ? [microphone] : []), speechSummary(progress.speech.state())].join(' · ');
    }
    return state?.consent ? tickedLine(state.consent, facts.members) : '';
  }

  function stepCard(progress: GetReady, step: StepNumber): HTMLElement {
    const { steps, setup } = progress;
    const isOpen = steps.open === step;
    const isDone = steps.done.has(step) && !isOpen;
    const look = isOpen ? '' : isDone ? ' done' : ' waiting';
    const said = isDone ? `Step ${step}, done: ` : `Step ${step}: `;
    const head = el('div', 'step-head', [el('h4', '', [el('span', 'visually-hidden', [said]), STEP_NAMES[step]])]);
    if (isOpen) head.append(el('span', 'fill', [OPEN_LINES[step]]));
    else if (isDone && setup.status === 'ready') {
      head.append(el('span', 'fill muted', [summary(progress, step, setup.facts)]));
      if (progress.begun === null && canOpen(steps, step)) {
        const again = button(CHANGE, { small: true, disabled: busy, onClick: () => move(progress, change(steps, step)) });
        again.setAttribute('aria-label', `Change step ${step}, ${STEP_NAMES[step]}`);
        head.append(again);
      }
    } else head.append(el('span', 'fill muted', [WAITING_LINES[step]]), badge('Waiting'));
    const number = el('span', 'step-n', [isDone ? '✓' : String(step)]);
    number.setAttribute('aria-hidden', 'true');
    const card = el('li', `card ready-step${look}`, [number, head]);
    if (isOpen) {
      card.setAttribute('aria-current', 'step');
      card.append(el('div', 'step-body', stepBody(progress, step)));
    }
    return card;
  }

  function stepBody(progress: GetReady, step: StepNumber): HTMLElement[] {
    const { setup } = progress;
    if (step === 1 || setup.status !== 'ready') return whoIsHere(progress);
    if (step === 2) return sound(progress);
    if (step === 3) return readAloudStep(progress, setup.facts);
    return startStep(progress);
  }

  function sessionBar(progress: GetReady): HTMLElement {
    const state = stateOf(progress);
    const facts = progress.setup.status === 'ready' ? progress.setup.facts : null;
    const consent = progress.steps.open === 4 ? (state?.consent ?? null) : null;
    const words: Content[] =
      consent === null
        ? [' · nothing is recorded before step 4']
        : [` · ${tickedLine(consent, facts?.members ?? [])} · recording starts with the button below`];
    // Steps opened on a meeting that records already ("Change who is here") say so: recording goes on meanwhile.
    const recordingNow = state?.recordingState === 'recording';
    const said = recordingNow
      ? el('p', '', [el('strong', '', ['Recording']), ' · recording goes on while you change who is here', ...(facts?.isPublic ? [' ', badge('Public project', 'warn')] : [])])
      : el('p', '', [el('strong', '', ['Not recording']), ...words, ...(facts?.isPublic ? [' ', badge('Public project', 'warn')] : [])]);
    said.setAttribute('role', 'status');
    const dot = el('span', 'sdot');
    dot.setAttribute('aria-hidden', 'true');
    const bar = el('div', 'banner session-bar idle', [dot, el('div', 'fill', [said])]);
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Recording');
    return bar;
  }

  // ---------- Starting: the meeting has begun, its agent gets ready ----------
  /** The first meeting agent of the project the agent tabs list as waiting for input: ready. */
  function readyAgent(progress: GetReady): AgentId | null {
    const ready = new Set(deps.tabs().filter((tab) => tab.waiting === true).map(({ id }) => id));
    return controller.agents.of(progress.project).find((id) => ready.has(id)) ?? null;
  }

  function anyAgent(progress: GetReady): AgentId | null {
    const running = new Set(deps.tabs().map(({ id }) => id));
    return controller.agents.of(progress.project).find((id) => running.has(id)) ?? null;
  }

  function openAgent(agentId: AgentId): void {
    controller.setGetReady(null);
    deps.navigate(AGENT_SCREEN, { agentId });
  }

  function heardLines(state: SessionState | null): HTMLElement {
    const lines = (state?.lines ?? []).flatMap((entry) => (entry.kind === 'line' ? [entry] : []));
    const list = el(
      'ol',
      'heard-lines',
      lines.map((line) => el('li', '', [el('time', '', [timeOf(line.at)]), el('span', '', [line.text])])),
    );
    list.tabIndex = 0;
    list.setAttribute('aria-label', 'Heard so far');
    return list;
  }

  function upNext(facts: GetReadyFacts, fit: readonly Ticket[]): HTMLElement {
    const declared = [...new Set(facts.members.flatMap((member) => member.domains))];
    const rows = fit.slice(0, UP_NEXT).map((ticket) => el('li', '', [el('span', 'grow', [el('strong', '', [ticket.title]), el('br', ''), ...subjectTags(ticket, declared)])]));
    const more = fit.length - UP_NEXT;
    return el('div', 'card stack', [
      el('h4', 'm0', ['Up next']),
      el('p', 'muted m0', [`${fitPhrase(fit.length)} the people here`]),
      el('ul', 'rows', rows),
      ...(more > 0 ? [el('p', 'm0', [`and ${more} more`])] : []),
    ]);
  }

  function starting(progress: GetReady, begun: { recording: boolean }): HTMLElement[] {
    const state = stateOf(progress);
    const facts = progress.setup.status === 'ready' ? progress.setup.facts : null;
    const present = state?.present ?? [];
    const names = listed((facts?.members ?? []).filter((member) => present.some((login) => sameLogin(login, member.login))).map(firstName));
    const agent = anyAgent(progress);
    const heard = begun.recording ? 'Recording has started: what is said is already being written down.' : 'Nothing is recorded: the answers are typed.';
    return [
      el('div', 'card stack', [
        loadingLine(AGENT_GETTING_READY),
        el('p', 'muted m0', [
          `The meeting agent (an AI assistant that asks the questions) is choosing the first ticket${names === '' ? '' : ` for ${names}`}. The first question appears here as soon as it is ready.`,
        ]),
        ...(agent === null ? [] : [el('div', 'actions', [button(OPEN_AGENT, { small: true, onClick: () => openAgent(agent) })])]),
      ]),
      el('div', 'card stack', [el('div', 'row', [el('h4', 'm0', ['Heard so far']), el('span', 'muted fill', [heard])]), heardLines(state)]),
      ...(facts === null ? [] : [upNext(facts, ticketsForPeople(facts.tickets, facts.members, present).fit)]),
    ];
  }

  // ---------- The page ----------
  // The checklist ends with its meeting: the meeting controller drops it then, whether or not this page is open.
  return {
    draw(progress) {
      level = null;
      followSpeech(progress);
      const notice = message === null ? [] : [note(message, 'err')];
      if (progress.leaving.left) {
        syncSoundCheck(null);
        return [pageTitle({ title: ENDING_TITLE }), ...notice, el('div', 'card stack', [loadingLine(ENDING_LINE)])];
      }
      syncSoundCheck(progress);
      const title = pageTitle({ title: GET_READY_TITLE, sub: GET_READY_SUB, back: { label: '← Meeting', onClick: () => notNow(progress) } });
      if (progress.begun !== null) {
        // Once the agent is ready the steps close and the Meeting page shows the running meeting; steps opened on a
        // meeting under way close at once, its agent already at work.
        if ((progress.joined || readyAgent(progress) !== null) && closing !== progress.speech) {
          closing = progress.speech;
          queueMicrotask(() => {
            if (controller.getReady()?.speech === progress.speech) controller.setGetReady(null);
          });
        }
        return [pageTitle({ title: 'Starting the meeting' }), ...notice, ...starting(progress, progress.begun)];
      }
      const list = el(
        'ol',
        'ready-list',
        STEP_NUMBERS.map((step) => stepCard(progress, step)),
      );
      list.setAttribute('aria-label', 'Steps before the meeting');
      return [title, sessionBar(progress), ...notice, list];
    },
    idle() {
      level = null;
      syncSoundCheck(null);
    },
    dispose() {
      disposed = true;
      stopLevels?.();
      watched?.stop();
      level = null;
      syncSoundCheck(null);
    },
  };
}
