// The meeting screen's panels, found by the agent tab's panel discovery (`@screens/*/tab-panel.ts`): the controls on a
// meeting agent's tab. The "Hears the meeting" switch is the agent page's own (`../agent-tab/hears-meeting.ts`).
import { createBrowserAudioCapture } from '../../audio';
import { meetingPanels } from './controls-panel';
import { meetingAgents } from './meeting-agents';

export default meetingPanels({ agents: meetingAgents, capture: createBrowserAudioCapture });
