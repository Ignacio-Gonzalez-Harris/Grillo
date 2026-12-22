/**
 * The get-ready checklist under way (decision record for the UX redesign, section 6 · Meetings): which step is open,
 * what was read for it, and whether the meeting has begun. The window's meeting controller keeps it, so a member who
 * leaves the Meeting page and comes back finds the steps as they left them.
 *
 * "Start a meeting" starts the meeting in main and its meeting agent in the background at once, so the agent is ready
 * by step 4 and is told who is here as they are ticked. Nothing is recorded: recording starts only with "Start
 * recording and begin".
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
  /** Set once the host began the meeting: the page waits for the meeting agent, then opens its tab. */
  begun: { recording: boolean } | null;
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

/** Opens the checklist for `project` and starts the meeting and its agent behind it. */
export function beginGetReady(project: ProjectId, deps: GetReadyDeps): GetReady {
  const { controller } = deps;
  const started: GetReady = { project, steps: FIRST_STEPS, setup: { status: 'starting' }, speech: trackSpeechToText(deps.grillo), begun: null };
  controller.setGetReady(started);
  setUp(project, deps).then(
    (ready) => updateGetReady(controller, started, () => ({ setup: ready })),
    (error: unknown) => updateGetReady(controller, started, () => ({ setup: { status: 'failed', message: messageOf(error) } })),
  );
  return started;
}

async function setUp(project: ProjectId, { store, grillo, controller }: GetReadyDeps): Promise<Setup> {
  const session = createSessionClient(grillo);
  const [host, members, tickets, isPublic] = await Promise.all([
    store.currentMember(project),
    store.listMembers(project),
    store.listTickets(project, { state: 'open' }),
    store.isPublicRepository(project).catch(() => true),
  ]);
  let running = await session.state();
  if (running === null) running = await session.startSession(project);
  else if (running.project !== project) throw new Error(`A meeting of ${running.project} is already running on this laptop.`);
  // The host is here unless they say otherwise.
  if (running.present.length === 0) await session.setPresent([host.login]);
  if (controller.agents.of(project).length === 0) {
    await startMeetingAgent(grillo, controller.agents, { project, folder: await projectFolder(store, project) });
  }
  return { status: 'ready', facts: { host, members, tickets, isPublic }, sessionId: running.id };
}
