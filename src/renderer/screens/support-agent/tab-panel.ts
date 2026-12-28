// Found by the agent tab's panel discovery (`@screens/*/tab-panel.ts`): the support agent's own page (where it was opened
// from, the greeting and the questions to start with), and the relayed note in the right-hand column of every agent
// tab a relayed message reaches.
import { relayNotePanel } from './relay-note';
import { supportPagePanel } from './support-page';

export default [supportPagePanel(), relayNotePanel()];
