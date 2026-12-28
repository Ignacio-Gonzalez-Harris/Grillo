// The meeting screen's panel, found by the agent tab's panel discovery (`@screens/*/tab-panel.ts`): it draws nothing on
// a meeting agent's tab and keeps what the agent needs while it runs; the meeting itself lives on the Meeting page.
// The "Hears the meeting" switch is the agent page's own (`../agent-tab/hears-meeting.ts`).
import { createXtermView } from '../../components/terminal/terminal-view';
import { meetingAgentPanel } from './live/meeting-agent-panel';
import { meetingController } from './meeting-controller';

export default [meetingAgentPanel({ controller: meetingController, createView: () => createXtermView() })];
