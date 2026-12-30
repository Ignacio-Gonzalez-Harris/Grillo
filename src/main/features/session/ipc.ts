import { app } from 'electron';
import type { FeatureContext } from '../../app/features';
import { appAgentRuntime, observeAgentList } from '../agents/ipc';
import { audioSlices } from '../audio/slices';
import { appStore } from '../store/ipc';
import { speechModelPathIn } from '../transcription/model';
import { createTranscriber } from '../transcription/transcriber';
import { createWhisperEngine } from '../transcription/whisper-engine';
import { announcingTranscriber, registerSessionChannels } from './channels';
import {
  heldTicketsIn,
  readLeftTickets,
  readOutcomes,
  readTicketHolds,
  recordingLiveAgents,
  releaseHoldsOf,
  releaseLeftBehindHolds,
  releasingHoldsOfStoppedTabs,
  releasingLeftBehindHoldsOfStartedTabs,
} from './holds';
import { createSessionHost, type SessionHost } from './session';
import { skippingQuietSlices } from './silence';
import { releasingOnQuit, releasingStoppedTab, releasingTickets } from './ticket-release';

/**
 * The live grilling session on IPC: the app's one store, the captured slices, whisper.cpp with the speech model the
 * transcription feature prepares (a slice too quiet to hold speech never reaches it), and the agent runtime the
 * session types or sends into. What the meeting agents hand the screen is read from their hold folders, and each
 * outcome they say is sent to the window once. A tab that stops has its ticket holds let go of, and the tickets it
 * held in the session released on the store, as are those the meeting agents still hold when the session ends or
 * Grillo quits. A tab that starts first clears the holds left behind in its project folder.
 */
export function register({ ipc, settings }: FeatureContext): void {
  const engine = createWhisperEngine({ modelPath: speechModelPathIn(app.getPath('userData')) });
  const store = appStore(settings);
  // A failed release shows above the open screen, whichever it is: the tab that held the ticket may have gone.
  const report = (message: string) => {
    console.warn(message);
    ipc.send('session:notice', message);
  };
  const releaseTickets = releasingTickets(store, report);
  // The transcriber announces the host's changes, so `changed` reads the host when a slice is done, never before.
  // A slice arriving announces too, so the meeting panel sees slices waiting to be transcribed.
  const changed = () => ipc.send('session:changed', host.state());
  const host: SessionHost = createSessionHost({
    store,
    slices: audioSlices,
    transcriber: announcingTranscriber(skippingQuietSlices(createTranscriber(engine)), changed),
    agents: {
      get choice() {
        return appAgentRuntime().choice;
      },
      write: (id, text) => appAgentRuntime().write(id, text),
      send: (id, text, held) => appAgentRuntime().send(id, text, held),
      sendAtPrompt: (id, text) => appAgentRuntime().sendAtPrompt(id, text),
      pressEnter: (id, held) => appAgentRuntime().pressEnter(id, held),
      list: () => appAgentRuntime().list(),
      ready: (id) => appAgentRuntime().ready(id),
      showsMenu: (id) => appAgentRuntime().showsMenu(id),
      menuClosed: (id) => appAgentRuntime().menuClosed(id),
    },
    held: (agentId, text, sent) => ipc.send('session:held', { agentId, text, sent }),
    sliceHeard: changed,
    changed,
    holds: readTicketHolds,
    left: readLeftTickets,
    outcomes: readOutcomes,
    outcomeSeen: (agentId, outcome) => ipc.send('session:outcome', { agentId, outcome }),
    releaseTickets,
    report,
  });
  registerSessionChannels(ipc, host);
  // A tab that stops mid-ticket never lets go of its hold itself, so the ticket would stay out of reach of every other
  // grilling agent on this laptop, and assigned to the host on GitHub: Grillo lets go of both.
  const releaseStoppedTab = releasingStoppedTab({ letGo: releaseHoldsOf, session: () => host.state(), release: releaseTickets });
  observeAgentList(releasingHoldsOfStoppedTabs(releaseStoppedTab, console.warn));
  // A hold whose agent is gone without Grillo seeing it stop (Grillo crashed, or the agent ran outside Grillo) would
  // keep its ticket from every agent for good: an agent starting in that project folder clears it first. Each Grillo
  // on the laptop records the agents it lists beside the holds, so the clearing never takes another live Grillo's.
  const recordLiveAgents = recordingLiveAgents(process.pid, console.warn);
  observeAgentList(recordLiveAgents);
  app.on('will-quit', () => recordLiveAgents([]));
  observeAgentList(releasingLeftBehindHoldsOfStartedTabs((folder, listed) => releaseLeftBehindHolds(folder, listed), console.warn));
  // Before the agents feature's will-quit stops the tabs, while their hold folders still say what they hold.
  app.on(
    'before-quit',
    releasingOnQuit({
      session: () => host.state(),
      folders: () => appAgentRuntime().list().map((agent) => agent.folder),
      heldIn: heldTicketsIn,
      release: releaseTickets,
      quit: () => app.quit(),
      report: console.warn,
    }),
  );
}
