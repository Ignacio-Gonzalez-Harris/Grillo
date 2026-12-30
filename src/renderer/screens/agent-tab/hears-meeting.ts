/**
 * The "Hears the meeting" switch in the status row of every agent's page (prototype `screen-generic-agent-tab`, state
 * `in-meeting`; decision record for the UX redesign, sections 6 and 7): while it is on, the session gives this agent
 * what is said in the meeting, as text: an interview agent with "Record this answer", any other agent with the
 * member's next message (issue #491), as its hint says.
 *
 * It decides who hears a recorded meeting, so the page shows only what the session says:
 * - the switch is in the page only while the session says a meeting is being recorded;
 * - on or off comes from the session (`session.state()`, then every `session:changed`), never from the window;
 * - after a change the session refuses, or a call that fails, the session is read again: the switch goes back to
 *   what it says, and the page says in words what was not done; if the session cannot be read either, it says that.
 */
import type { SessionState } from '../../../shared/session';
import { createSessionClient } from '../../../shared/session-ipc';
import { toggle } from '../../theme/components';
import { el, messageOf, note } from '../map/view';
import type { TabPanel } from './tab-panels';

export const HEARS_MEETING = 'Hears the meeting';
/** The hint on an interview agent's page: what it heard goes with "Record this answer". */
export const HEARS_MEETING_HINT = 'While recording is on, this agent gets what is said in the meeting as text.';
/** The hint on any other agent's page: what it heard goes with the member's next message (issue #491). */
export const HEARS_MEETING_NEXT_MESSAGE_HINT = 'While recording is on, what is said is kept and sent with your next message.';

/** A change the person asked for that did not go through, and why. */
interface FailedChange {
  asked: boolean;
  why: string;
}

/** What the page says under the switch after a failed change: what is true now first, then the reason. */
function failedChangeText(failed: FailedChange, sessionRead: boolean): string {
  if (!sessionRead) return `Grillo cannot tell right now whether this agent hears the meeting. ${failed.why}`;
  return failed.asked
    ? `Not turned on: this agent does not hear the meeting. ${failed.why}`
    : `Not turned off: this agent still hears the meeting. ${failed.why}`;
}

export function hearsMeetingPanel(): TabPanel {
  return {
    kinds: 'all',
    slot: 'status',
    priority: 0,
    mount(container, { agent, grillo }) {
      const session = createSessionClient(grillo);
      /** What the session last said; null while no meeting runs, and until it has answered. */
      let told: SessionState | null = null;
      /** False only while the newest try to read the session failed and it has not spoken since. */
      let sessionRead = true;
      let newestRead = 0;
      let failed: FailedChange | undefined;
      let problem: HTMLElement | undefined;
      /** The person's changes, one call at a time, in the order they were made. */
      let changes: Promise<void> = Promise.resolve();
      let disposed = false;

      const { root, input } = toggle(HEARS_MEETING, {
        onChange: (on) => {
          changes = changes.then(() => change(on));
        },
      });
      // Read out as a switch that is on or off; the label's words are its name.
      input.setAttribute('role', 'switch');
      root.title = agent.kind === 'grilling' ? HEARS_MEETING_HINT : HEARS_MEETING_NEXT_MESSAGE_HINT;
      const holder = el('div', 'hears-meeting', [root]);

      const hears = (): boolean => told?.channels.includes(agent.id) ?? false;

      function showProblem(text: string): void {
        if (text === (problem?.textContent ?? '')) return;
        problem?.remove();
        problem = text === '' ? undefined : note(text, 'err');
        if (problem) holder.append(problem);
      }

      /** Draws what the session says. The switch itself is never rebuilt or moved, so it keeps the keyboard. */
      function draw(): void {
        if (disposed) return;
        if (told?.recording !== true) {
          failed = undefined;
          showProblem('');
          holder.remove();
          return;
        }
        input.checked = hears();
        // The session ended up where the person asked, whatever the call answered: nothing is left to say.
        if (failed && sessionRead && failed.asked === hears()) failed = undefined;
        showProblem(failed ? failedChangeText(failed, sessionRead) : '');
        if (holder.parentElement !== container) container.append(holder);
      }

      function sessionSaid(state: SessionState | null): void {
        told = state;
        sessionRead = true;
        draw();
      }

      async function read(): Promise<void> {
        newestRead += 1;
        const mine = newestRead;
        try {
          const state = await session.state();
          if (mine === newestRead) sessionSaid(state);
        } catch {
          // Nothing newer came meanwhile: the page keeps what the session last said, and says it cannot tell.
          if (mine === newestRead) sessionRead = false;
          draw();
        }
      }

      async function change(on: boolean): Promise<void> {
        if (disposed) return;
        failed = undefined;
        try {
          await session.setChannel(agent.id, on);
        } catch (error) {
          failed = { asked: on, why: messageOf(error) };
        }
        await read();
      }

      const stopFollowing = grillo.on('session:changed', (state) => {
        // What the session announces is newer than any read still on its way.
        newestRead += 1;
        sessionSaid(state);
      });
      void read();

      return {
        dispose() {
          disposed = true;
          stopFollowing();
          holder.remove();
        },
      };
    },
  };
}
