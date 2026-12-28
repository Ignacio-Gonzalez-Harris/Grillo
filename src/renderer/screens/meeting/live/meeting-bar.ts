/**
 * The meeting bar (prototype `screen-meeting`, states live, paused, capture-stopped and typed-only): always there while
 * a meeting runs, it says in words whether Grillo records. Four looks: red "Recording 12:40 · People in this room" with
 * the sound level; dark "Not recording · paused 10:15 · 02:10" with "Resume recording"; dark "Not recording ·
 * microphone unplugged 10:15 · 1:32 missed" with "Resume recording" and the other source; and "Not recording · typed
 * answers only" with "Start recording…". A "Public project" pill stays on it for the whole meeting, and under its words
 * the chips of who is here and of the consent given (../people/bar-chips.ts). "More" (a second ticket at the same time,
 * "Change who is here…", "Change the sound source…", the whole meeting so far), "Room view" and "End meeting" are always
 * there; in Room view the bar keeps its recording buttons and "Leave Room view" only. The
 * sound source changes only while nothing records: "More" says to pause first, and the paused bar offers "Change sound
 * source" and names the source recording resumes on.
 *
 * The dark bar's clock counts what is being missed since the pause or the stop. Each change of the recording state is
 * said once to screen readers, by a live line of its own: the bar's words, which change every second, are not.
 */
import type { CaptureSource } from '../../../../shared/audio';
import type { RecordingState, SessionState, StopReason } from '../../../../shared/session';
import { badge, button } from '../../../theme/components';
import { openMenu, popoverHost } from '../../../theme/overlays';
import { el, type Content } from '../../map/view';
import { HEARD_LEVEL, LEVEL_BARS, SOURCES } from '../get-ready/get-ready-view';
import type { MeetingController } from '../meeting-controller';
import { SECOND_TICKET, SECOND_TICKET_TEXT } from '../moments/moment';
import { clockText, minutesOf, msSince } from './times';

export const PAUSE = 'Pause';
export const RESUME = 'Resume recording';
export const START_RECORDING = 'Start recording…';
export const MORE = 'More ▾';
export const END_MEETING = 'End meeting';
export const ROOM_VIEW = 'Room view';
export const ROOM_VIEW_TIP = 'Show only the question, the answers and what is heard: for a projector or a shared screen';
export const LEAVE_ROOM_VIEW = 'Leave Room view';
export const SHOW_WHOLE_SO_FAR = 'Show the whole meeting so far';
export const PUBLIC_PILL = 'Public project';
export const CHANGE_WHO_MENU = 'Change who is here…';
export const CHANGE_SOURCE_MENU = 'Change the sound source…';
/** Why the sound source cannot change while recording: main refuses it too. */
export const PAUSE_FIRST = 'Pause the recording first.';
/** On the paused bar. */
export const CHANGE_SOURCE = 'Change sound source';
export const SOURCE_MENU = 'Sound source';
/** The shortcut that pauses and resumes, in the words the buttons' tips use. */
export const PAUSE_SHORTCUT = 'Ctrl+Shift+P';

/** Where the meeting records, in the words of the get-ready step. */
export const SOURCE_WORDS: Record<CaptureSource, string> = { microphone: 'People in this room', call: 'People on a call' };
/** What stopped, on the dark bar. */
const STOPPED_WORDS: Record<StopReason, string> = { microphone: 'microphone unplugged', call: 'call sound stopped' };
/** The other source, offered on the dark bar when the one recorded stopped by itself. */
export const OTHER_SOURCE: Record<StopReason, { source: CaptureSource; label: string }> = {
  microphone: { source: 'call', label: 'Use the call’s sound instead' },
  call: { source: 'microphone', label: 'Use this laptop’s microphone instead' },
};
/** What a screen reader hears once when the recording state changes. */
export const ANNOUNCED: Record<Exclude<RecordingState, 'not-started'>, string> = {
  recording: 'Recording started',
  paused: 'Recording paused',
  stopped: 'Recording stopped',
};
const STOPPED_REASONS: Record<StopReason, string> = { microphone: 'the microphone was unplugged', call: 'the call’s sound stopped' };

export interface MeetingBarDeps {
  controller: MeetingController;
  now: () => Date;
  /** The meeting's facts under the bar's words: who is here and the consent given (../people/bar-chips.ts). */
  chips: HTMLElement;
  /** Opens the "Here" pop-over. */
  changeWho(): void;
  /** The meeting records `source` from its next recording; only ever asked while nothing records. */
  changeSource(source: CaptureSource): void;
  pause(): void;
  /** Recording goes on, on `source`: the meeting's own, or the other one after a stop. */
  resume(source: CaptureSource): void;
  /** Opens the get-ready steps for a meeting that began with typed answers only. */
  startRecording(): void;
  showWholeMeeting(): void;
  /** "Work on a second ticket at the same time": one more meeting agent, while the host stays on the question in hand. */
  secondTicket(): void;
  end(): void;
  /** "Room view" (on) and "Leave Room view" (off). */
  roomView(on: boolean): void;
}

export interface MeetingBarView {
  state: SessionState;
  isPublic: boolean;
  busy: boolean;
  /** Why a second ticket cannot be opened now; null while it can. */
  noSecond: string | null;
  /** True in Room view: the bar keeps its words and its main button, and offers only "Leave Room view" beside them. */
  room: boolean;
}

export interface MeetingBar {
  el: HTMLElement;
  update(view: MeetingBarView): void;
  /** Counts the clock on, once a second. */
  tick(): void;
  dispose(): void;
}

/** The words a screen reader hears once for a recording state, with the reason a recording stopped by itself. */
export function announcement(state: SessionState): string | null {
  if (state.recordingState === 'not-started') return null;
  if (state.recordingState !== 'stopped' || state.stopReason === null) return ANNOUNCED[state.recordingState];
  return `${ANNOUNCED.stopped}: ${STOPPED_REASONS[state.stopReason]}`;
}

export function createMeetingBar(deps: MeetingBarDeps): MeetingBar {
  const { controller } = deps;
  const said = el('p', '');
  const facts = el('div', 'fill', [said, deps.chips]);
  const actions = el('span', 'bar-actions');
  const dot = el('span', 'sdot');
  dot.setAttribute('aria-hidden', 'true');
  const announcer = el('span', 'visually-hidden');
  announcer.setAttribute('role', 'status');
  const root = el('div', 'banner session-bar idle', [dot, facts, actions, announcer]);
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Recording');

  let shown: MeetingBarView | null = null;
  /** The look last drawn, so the words and the buttons are drawn again only when it changes. */
  let drawn = '';
  /** The recording state last said to screen readers; the first one is the state the page opened on, never said. */
  let lastSaid: string | null = null;
  let clock: HTMLElement | null = null;
  /** True when a bar button had the focus as the bar changed and none could take it back yet. */
  let focusBack = false;
  let level: HTMLElement | null = null;
  let lastLevel = 0;

  const stopLevels = controller.onLevel((value) => {
    lastLevel = value;
    if (level !== null) showLevel(level, value);
  });

  function showLevel(meter: HTMLElement, value: number): void {
    const lit = Math.round(Math.min(1, Math.max(0, value)) * LEVEL_BARS);
    [...meter.children].forEach((bar, at) => bar.classList.toggle('on', at < lit));
    meter.setAttribute('aria-label', value >= HEARD_LEVEL ? 'Sound level: Grillo hears speech' : 'Sound level: nothing heard');
  }

  function levelMeter(): HTMLElement {
    const meter = el('span', 'level', Array.from({ length: LEVEL_BARS }, () => el('span', '')));
    meter.setAttribute('role', 'img');
    showLevel(meter, lastLevel);
    return meter;
  }

  function clockOf(title: string): HTMLElement {
    const made = el('span', 'clock');
    made.title = title;
    made.setAttribute('role', 'timer');
    return made;
  }

  /** The bar's clock: the time recorded while recording; on a dark bar, the time missed since the pause or the stop. */
  function clockValue(state: SessionState): string {
    return clockText(state.recordingState === 'recording' ? controller.recordedMs() : msSince(state.recordingSince, deps.now()));
  }

  function words(state: SessionState): Content[] {
    clock = null;
    level = null;
    if (state.recordingState === 'recording') {
      clock = clockOf('Recorded so far');
      level = levelMeter();
      return [el('strong', '', ['Recording']), ' ', clock, ` · ${SOURCE_WORDS[state.source]} `, level];
    }
    if (state.recordingState === 'paused') {
      clock = clockOf('Paused for');
      // The source recording resumes on, so a change of it shows at once.
      return [el('strong', '', ['Not recording']), ` · paused ${minutesOf(state.recordingSince)} · `, clock, ` · ${SOURCE_WORDS[state.source]}`];
    }
    if (state.recordingState === 'stopped') {
      const what = STOPPED_WORDS[state.stopReason ?? state.source];
      clock = clockOf('Not recorded so far');
      return [el('strong', '', ['Not recording']), ` · ${what} ${minutesOf(state.recordingSince)} · `, clock, ' missed'];
    }
    return [el('strong', '', ['Not recording']), ' · typed answers only'];
  }

  function withTip(made: HTMLButtonElement, tip: string): HTMLButtonElement {
    made.title = tip;
    return made;
  }

  /** The two sound sources, the one recorded now ticked; picking the other changes it. */
  function openSources(opener: HTMLElement): void {
    const current = shown?.state.source;
    openMenu(opener, {
      name: SOURCE_MENU,
      align: 'right',
      wide: true,
      items: SOURCES.map(({ source, title, text }) => ({
        label: title,
        text,
        checked: source === current,
        onSelect: () => {
          if (source !== current) deps.changeSource(source);
        },
      })),
    });
  }

  function moreButton(busy: boolean): HTMLElement {
    const more = button(MORE, { small: true, disabled: busy });
    more.addEventListener('click', () => {
      const noSecond = shown?.noSecond ?? null;
      const recording = shown?.state.recordingState === 'recording';
      openMenu(more, {
        name: 'More actions',
        align: 'right',
        wide: true,
        items: [
          { label: SECOND_TICKET, text: noSecond ?? SECOND_TICKET_TEXT, disabled: noSecond !== null, onSelect: () => deps.secondTicket() },
          { label: CHANGE_WHO_MENU, onSelect: () => deps.changeWho() },
          {
            label: CHANGE_SOURCE_MENU,
            ...(recording ? { text: PAUSE_FIRST, disabled: true } : {}),
            // The menu has closed and given focus back to "More": the sources hang from it in its place.
            onSelect: () => openSources(more),
          },
          { label: SHOW_WHOLE_SO_FAR, onSelect: () => deps.showWholeMeeting() },
        ],
      });
    });
    return popoverHost(more, 'menu');
  }

  function changeSourceButton(busy: boolean): HTMLElement {
    const change = button(CHANGE_SOURCE, { small: true, disabled: busy });
    change.addEventListener('click', () => openSources(change));
    return popoverHost(change, 'menu');
  }

  function buttons(state: SessionState, busy: boolean, room: boolean): HTMLElement[] {
    const main: HTMLElement[] = [];
    if (state.recordingState === 'recording') {
      main.push(withTip(button(PAUSE, { small: true, disabled: busy, onClick: () => deps.pause() }), `Pause the recording (${PAUSE_SHORTCUT})`));
    } else if (state.recordingState === 'not-started') {
      main.push(withTip(button(START_RECORDING, { small: true, disabled: busy, onClick: () => deps.startRecording() }), 'Opens the line to read aloud first'));
    } else {
      main.push(withTip(button(RESUME, { small: true, disabled: busy, onClick: () => deps.resume(state.source) }), `Resume recording (${PAUSE_SHORTCUT})`));
      if (state.recordingState === 'paused') main.push(changeSourceButton(busy));
      if (state.recordingState === 'stopped' && state.stopReason !== null) {
        const other = OTHER_SOURCE[state.stopReason];
        main.push(button(other.label, { small: true, disabled: busy, onClick: () => deps.resume(other.source) }));
      }
    }
    if (room) return [...main, button(LEAVE_ROOM_VIEW, { small: true, onClick: () => deps.roomView(false) })];
    const roomView = withTip(button(ROOM_VIEW, { small: true, onClick: () => deps.roomView(true) }), ROOM_VIEW_TIP);
    return [...main, roomView, moreButton(busy), button(END_MEETING, { small: true, disabled: busy, onClick: () => deps.end() })];
  }

  function look(state: SessionState): string {
    if (state.recordingState === 'recording') return 'rec';
    return state.recordingState === 'not-started' ? 'idle' : 'stopped';
  }

  function announce(state: SessionState): void {
    const key = state.recordingState;
    if (lastSaid !== null && lastSaid !== key) announcer.textContent = announcement(state) ?? '';
    lastSaid = key;
  }

  return {
    el: root,
    update(view) {
      shown = view;
      const { state, isPublic, busy, room } = view;
      const key = [state.recordingState, state.recordingSince, state.stopReason, state.source, isPublic, busy, room].join(' ');
      announce(state);
      if (key !== drawn) {
        drawn = key;
        root.className = `banner session-bar ${look(state)}`;
        said.replaceChildren(...words(state), ...(isPublic ? [' ', badge(PUBLIC_PILL, 'warn')] : []));
        // A press that changes the look keeps the focus on the bar's main button.
        // While the press is under way every button is off, so the focus waits for the bar's next look.
        focusBack ||= actions.contains(document.activeElement);
        actions.replaceChildren(...buttons(state, busy, room));
        const target = actions.querySelector<HTMLButtonElement>('button:not(:disabled)');
        if (focusBack && target !== null) {
          target.focus();
          focusBack = false;
        }
      }
      this.tick();
    },
    tick() {
      if (shown !== null && clock !== null) clock.textContent = clockValue(shown.state);
    },
    dispose() {
      stopLevels();
    },
  };
}
