// The Meeting page, found by the shell's screen discovery (`@screens/*/index.ts`). Opened with
// `{ project: '<owner>/<repo>' }`, or with nothing for the project opened last on this laptop. Its start hook sets the
// window's meeting controller following the meeting in main, so what a meeting needs outlives the page.
import type { ScreenModule } from '../../app/screens';
import { createStoreClient } from '../../../shared/store';
import { meetingController, type MeetingController } from './meeting-controller';
import { mountMeetingPage } from './meeting-page';

/** The Meeting screen around one controller: the window's in the app, a test's own in tests. */
export function meetingScreen(controller: MeetingController): ScreenModule {
  return {
    id: 'meeting',
    title: 'Meeting',
    ownPageTitle: true,
    start: (shell) => controller.follow(shell.grillo),
    mount: (el, params, shell) =>
      mountMeetingPage(el, params, {
        store: createStoreClient(shell.grillo),
        grillo: shell.grillo,
        navigate: shell.navigate,
        onAgentTabs: shell.onAgentTabs,
        controller,
        setRoomView: shell.setRoomView,
      }),
  };
}

const screen = meetingScreen(meetingController);

export const id = screen.id;
export const title = screen.title;
export const ownPageTitle = true;
export const start = screen.start;
export const mount = screen.mount;
