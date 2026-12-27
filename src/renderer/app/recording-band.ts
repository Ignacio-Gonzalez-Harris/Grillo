/**
 * The recording band above the header (prototype screen-shell-kit, state shell-variants: the windows "Recording",
 * "Recording paused" and "Recording stopped by itself"; decision record for the UX redesign, section 6 · Meetings).
 * While a meeting records, every page but the meeting's own shows the red band with a running clock; once a person
 * paused it, or it stopped by itself, the band turns dark and says since when nothing is recorded, so "off" never looks
 * like "on". No meeting, or one whose recording has not started yet, shows no band.
 *
 * The band is given every session state the navigation row reads or is told (`session:state`, then every
 * `session:changed`), and reads it through the same reader as the Meeting pill and the meeting chip, so the three
 * always say the same. A screen reader hears each band
 * once: the band is drawn again only when what it says changes, and its clock is a timer that is never read out.
 */
import { banner, button, element } from '../theme/components';
import { readMeeting, type MeetingFacts } from './meeting-state';

export interface RecordingBandOptions {
  /** Opens the meeting of `project`. */
  openMeeting(project: string): void;
  /** True while the open page is the meeting's own, where the meeting shows its own bar: then the band stays away. */
  onMeetingPage(meeting: MeetingFacts): boolean;
  /** The time now; the clock counts from it. */
  now?: () => number;
}

export interface RecordingBand {
  /** The band's place above the header; empty while there is nothing to say. */
  root: HTMLElement;
  /** The session as it was read or announced, unchecked: anything but a session counts as no meeting. */
  setMeeting(state: unknown): void;
  /** The open page changed: the band shows or hides by it. */
  pageOpened(): void;
  dispose(): void;
}

type ShownMeeting = MeetingFacts & { project: string };

export const BACK_TO_MEETING = 'Back to the meeting';
const SOUND_NOT_KEPT = ' · the sound is not kept';
const PAUSED_REST = ' · nothing is recorded until someone resumes';
const STOPPED_REST = ' · go back to the meeting to start it again';

const SECOND_MS = 1000;
const pad = (value: number) => String(value).padStart(2, '0');

/** A recording clock: "08:15", and "1:02:03" past an hour, as the Meeting page counts. */
function clockText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / SECOND_MS));
  const hours = Math.floor(seconds / 3600);
  const rest = `${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}

/** "10:15", the laptop's time of an ISO moment; empty when it is not one. */
function timeOf(moment: string | null): string {
  const at = moment === null ? new Date(Number.NaN) : new Date(moment);
  return Number.isNaN(at.getTime()) ? '' : `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

function clockElement(text: string): HTMLSpanElement {
  const clock = element('span', ['clock'], [text]);
  // A timer is never read out by itself, so the band is heard once, not every second.
  clock.setAttribute('role', 'timer');
  clock.setAttribute('aria-live', 'off');
  return clock;
}

export function createRecordingBand({ openMeeting, onMeetingPage, now = () => Date.now() }: RecordingBandOptions): RecordingBand {
  const root = element('div', ['recording-band']);
  let meeting: MeetingFacts | null = null;
  /** When the meeting state shown was received: a running clock adds the time since. */
  let receivedAt = 0;
  /** What the band says now, so it is drawn again only when that changes. */
  let drawnKey = '';
  let clock: HTMLSpanElement | null = null;
  let ticking: ReturnType<typeof setInterval> | undefined;
  let disposed = false;

  const recordedMs = (): number => (meeting === null ? 0 : meeting.recordedMs + Math.max(0, now() - receivedAt));

  function stopTicking(): void {
    if (ticking !== undefined) clearInterval(ticking);
    ticking = undefined;
  }

  function bandFor(shown: ShownMeeting): HTMLElement {
    const back = button(BACK_TO_MEETING, { small: true, onClick: () => openMeeting(shown.project) });
    if (shown.recording === 'recording') {
      clock = clockElement(clockText(recordedMs()));
      return banner({ tone: 'rec', message: ['Recording ', clock, SOUND_NOT_KEPT], actions: [back] });
    }
    clock = null;
    const at = clockElement(timeOf(shown.since));
    const message =
      shown.recording === 'paused'
        ? ['Not recording · paused at ', at, PAUSED_REST]
        : ['Not recording · the recording stopped at ', at, STOPPED_REST];
    return banner({ tone: 'stopped', message, actions: [back] });
  }

  /** The meeting the band speaks of now, or null when it shows nothing. */
  function shownMeeting(): ShownMeeting | null {
    if (meeting === null || meeting.project === null || meeting.recording === 'not-started') return null;
    return onMeetingPage(meeting) ? null : { ...meeting, project: meeting.project };
  }

  function showClock(): void {
    if (clock !== null) clock.textContent = clockText(recordedMs());
  }

  function draw(): void {
    const shown = shownMeeting();
    const key = shown === null ? '' : JSON.stringify([shown.project, shown.recording, shown.recording === 'recording' ? null : shown.since]);
    if (key !== drawnKey) {
      drawnKey = key;
      clock = null;
      root.replaceChildren(...(shown === null ? [] : [bandFor(shown)]));
    }
    showClock();
    if (clock === null) stopTicking();
    else ticking ??= setInterval(showClock, SECOND_MS);
  }

  return {
    root,
    setMeeting(state) {
      if (disposed) return;
      meeting = readMeeting(state);
      receivedAt = now();
      draw();
    },
    pageOpened: () => draw(),
    dispose() {
      disposed = true;
      stopTicking();
    },
  };
}
