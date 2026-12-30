/**
 * The get-ready checklist under way (decision record for the UX redesign, section 6 · Meetings): which step is open,
 * what was read for it, and whether the meeting has begun. The window's meeting controller keeps it, so a member who
 * leaves the Meeting page and comes back finds the steps as they left them.
 *
 * "Start a meeting" starts the meeting in main and its meeting agent in the background at once, so the agent is ready
 * by step 4. It is told the meeting once ready, and who is here only once the host begins, so its first ticket fits
 * the people ticked then. Nothing is recorded: recording starts only with "Start recording and begin".
 */
import type { Store } from '../../../../main/store/store';
import type { Member, ProjectId, Ticket } from '../../../../main/store/types';
import type { GrilloApi } from '../../../../shared/ipc';
import { createSessionClient } from '../../../../shared/session-ipc';
import { projectFolder } from '../../map/map-data';
import { messageOf } from '../../map/view';
import { startMeetingAgent } from '../meeting-agents';
import type { MeetingController } from '../meeting-controller';
import { trackSpeechToText, type SpeechToTextTracker } from './speech-to-text';
import { FIRST_STEPS, type Steps } from './steps';

/** What the steps show, read once when the checklist starts. */
export interface GetReadyFacts {
  /** The member signed in on this laptop: the host, the only one who may tick consent. */
  host: Member;
  members: Member[];
  /** The open tickets. */
  tickets: Ticket[];
  /** In doubt, true: saying so needlessly costs a sentence, staying silent costs consent. */
  isPublic: boolean;
}

export type Setup =
  | { status: 'starting' }
  | { status: 'ready'; facts: GetReadyFacts; sessionId: string }
  | { status: 'failed'; message: string };

export interface GetReady {
  project: ProjectId;
  steps: Steps;
  setup: Setup;
  speech: SpeechToTextTracker;
  /** Set once the host began the meeting: the page waits for the meeting agent, then shows the running meeting. */
  begun: { recording: boolean } | null;
  /**
   * True for steps opened on a meeting already under way ("Start recording…" in a meeting begun with typed answers
   * only): leaving them closes the steps and the meeting goes on.
   */
  joined: boolean;
  /** Settles once the set-up behind the steps has finished, whether it worked or not. */
  setUpSettled: Promise<void>;
  /**
   * Set when the host left the steps: the set-up starts nothing more, and `done` settles once what it started has
   * ended. The checklist stays, showing that it ends, until then, and a new start waits for it.
   */
  leaving: Leaving;
}

export interface Leaving {
  left: boolean;
  done: Promise<void> | null;
}

export interface GetReadyDeps {
  store: Store;
  grillo: GrilloApi;
  controller: MeetingController;
}

/** Applies `change` to the checklist under way, unless it is no longer the one `of` names. */
export function updateGetReady(controller: MeetingController, of: GetReady, change: (current: GetReady) => Partial<GetReady>): void {
  const current = controller.getReady();
  if (current === null || current.speech !== of.speech) return;
  controller.setGetReady({ ...current, ...change(current) });
}

/**
 * Opens the checklist for `project` and starts the meeting and its agent behind it, once an earlier checklist that
 * is still ending what it started has done so: a new start never reuses, nor is undone by, a meeting being ended.
 */
export function beginGetReady(project: ProjectId, deps: GetReadyDeps, options: { steps?: Steps; joined?: boolean } = {}): GetReady {
  const { controller } = deps;
  const steps = options.steps ?? FIRST_STEPS;
  const earlierLeave = controller.getReady()?.leaving.done ?? Promise.resolve();
  const leaving: Leaving = { left: false, done: null };
  const setUpSettled = earlierLeave
    // A leave that failed left its meeting as it was: this set-up then finds it running and says so, or reuses it.
    .catch(() => undefined)
    .then(() => setUp(project, deps, leaving))
    .then(
    (ready) => updateGetReady(controller, started, () => ({ setup: ready })),
    (error: unknown) => updateGetReady(controller, started, () => ({ setup: { status: 'failed', message: messageOf(error) } })),
  );
  const started: GetReady = {
    project,
    steps,
    setup: { status: 'starting' },
    speech: trackSpeechToText(deps.grillo),
    begun: null,
    joined: options.joined === true,
    setUpSettled,
    leaving,
  };
  controller.setGetReady(started);
  // Steps opened past "Sound" have not asked for speech-to-text yet: recording waits for it.
  if (steps.open > 2) started.speech.ensure();
  return started;
}

/**
 * The host left the steps ("Not now", "← Meeting"): once the set-up behind them has settled, ends the meeting of
 * `progress`'s project and stops its meeting agents, whatever the set-up got as far as starting. A meeting of another
 * project is left alone. Asked twice, it ends once: the second call gets the first one's promise.
 */
export function leaveGetReady(progress: GetReady, { grillo, controller }: Pick<GetReadyDeps, 'grillo' | 'controller'>): Promise<void> {
  const { leaving } = progress;
  if (leaving.done !== null) return leaving.done;
  leaving.left = true;
  leaving.done = (async () => {
    await progress.setUpSettled;
    const running = await createSessionClient(grillo).state();
    const ours = running?.project === progress.project;
    if (ours || controller.agents.of(progress.project).length > 0) await controller.endMeeting(grillo, progress.project);
  })();
  return leaving.done;
}

/** Thrown when the host left before the set-up was done: it starts nothing more. */
class LeftBeforeReady extends Error {}

async function setUp(project: ProjectId, { store, grillo, controller }: GetReadyDeps, leaving: { left: boolean }): Promise<Setup> {
  const goOn = () => {
    if (leaving.left) throw new LeftBeforeReady('The host left the steps before the meeting was ready.');
  };
  const session = createSessionClient(grillo);
  const [host, members, tickets, isPublic] = await Promise.all([
    store.currentMember(project),
    store.listMembers(project),
    store.listTickets(project, { state: 'open' }),
    store.isPublicRepository(project).catch(() => true),
  ]);
  goOn();
  let running = await session.state();
  if (running === null) running = await session.startSession(project);
  else if (running.project !== project) throw new Error(`A meeting of ${running.project} is already running on this laptop.`);
  // The host is here unless they say otherwise.
  if (running.present.length === 0) await session.setPresent([host.login]);
  if (controller.agents.of(project).length === 0) {
    const folder = await projectFolder(store, project);
    goOn();
    await startMeetingAgent(grillo, controller.agents, { project, folder });
  }
  return { status: 'ready', facts: { host, members, tickets, isPublic }, sessionId: running.id };
}
