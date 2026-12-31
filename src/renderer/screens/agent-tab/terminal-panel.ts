import '../../components/terminal/terminal.css';
import type { AgentInfo } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { connectAgentTerminal, interruptAgent, pressKey, sendMessage, sendWithHeard } from '../../components/terminal/agent-terminal';
import { createFirstUseCard } from '../../components/terminal/first-use-card';
import { createQuickReplyRow } from '../../components/terminal/quick-reply';
import { createStatusLine } from '../../components/terminal/status-line';
import { createTerminalPreferences, type TerminalPreferences } from '../../components/terminal/terminal-preferences';
import { createXtermView, type TerminalView } from '../../components/terminal/terminal-view';
import { START_FONT_SIZE_TOKEN, stepTextSize, textSizeToken } from '../../components/terminal/text-size';
import { createTypeBox } from '../../components/terminal/type-box';
import { CHANGES_SHOWN_FOR, watchAgentChanges } from '../agent-changes/watch';
import { sendLed } from './message-leads';
import { slotPart, type TabPanel } from './tab-panels';

/** The priority of the built-in body; release 2's chat view registers a body panel above it. */
export const TERMINAL_PRIORITY = 0;
/** The status line opens the status row, and the first-use card comes first above the terminal. */
export const TERMINAL_HELPERS_PRIORITY = 10;

/**
 * The default body of every agent's tab (release 1): the raw Claude Code terminal, wired to the agent runtime, with
 * its helpers. Above it, in the page's status row, the status line (the agent's kind, its state in words, what to do,
 * and the text size); above that, the first time, "How to talk to an agent". Under it Quick reply and the message box.
 * Typing works in the terminal and in the box, always. The helpers follow the agent's state as the list changes.
 *
 * The status line and the card are drawn by the body, which knows the agent's state, into parts the two other panels
 * show; on a chat agent's tab they stay empty and take no room.
 *
 * Called without a terminal maker it answers the app's one set of panels, so the chat view, which hands a terminal
 * agent's tab to `terminalPanel()`, fills the very parts the agent page shows. Tests pass their own maker and get a
 * set of their own.
 */
export function terminalPanels(createView?: () => TerminalView): TabPanel[] {
  if (createView) return buildTerminalPanels(createView);
  appPanels ??= buildTerminalPanels(createXtermView);
  return appPanels;
}

/** The terminal body: the app's own without a maker, whose helpers show where the app's panels are registered. */
export function terminalPanel(createView?: () => TerminalView): TabPanel {
  return terminalPanels(createView)[0];
}

/** The app's one set of terminal panels, built the first time it is asked for. */
let appPanels: TabPanel[] | undefined;

/** One copy of the preferences for every agent page on this laptop. */
const preferencesByLaptop = new WeakMap<GrilloApi, TerminalPreferences>();

function preferencesOf(grillo: GrilloApi): TerminalPreferences {
  let preferences = preferencesByLaptop.get(grillo);
  if (!preferences) {
    preferences = createTerminalPreferences(grillo);
    preferencesByLaptop.set(grillo, preferences);
  }
  return preferences;
}

function buildTerminalPanels(createView: () => TerminalView): TabPanel[] {
  const statusPart = slotPart('status', 'all', TERMINAL_HELPERS_PRIORITY, 'terminal-status');
  const helpPart = slotPart('above', 'all', TERMINAL_HELPERS_PRIORITY, 'terminal-help-part');

  const body: TabPanel = {
    kinds: 'all',
    slot: 'body',
    priority: TERMINAL_PRIORITY,
    mount(el, { agent, grillo, shell }) {
      const prefs = preferencesOf(grillo);
      const view = createView();
      const terminal = connectAgentTerminal(grillo, agent.id, view);
      /** Keys and messages reach the agent one after the other, never one inside another. */
      let queue: Promise<void> = Promise.resolve();
      const inTurn = (send: () => Promise<void>): void => {
        queue = queue.then(send);
      };

      // The panel carries the padding; xterm.js fits itself to the unpadded screen inside it.
      const screen = document.createElement('div');
      screen.className = 'agent-terminal-screen';
      const panel = document.createElement('div');
      panel.className = 'agent-terminal';
      panel.append(screen);

      const status = createStatusLine(agent, (step) => prefs.setTextSize(stepTextSize(prefs.textSize, step)));
      const quickReply = createQuickReplyRow({
        onKey: (key) => inTurn(() => pressKey(grillo, agent.id, key)),
        onMessage: (text) => inTurn(async () => typeBox.say((await sendMessage(grillo, agent.id, text))?.reason ?? '')),
      });
      // A message is sent only at the prompt. One never typed (a list was showing) comes back into the box; one already
      // typed into Claude Code's input box (a list came before its Enter) stays there, so it is never sent twice. An
      // agent other than an interview agent gets what it heard in a meeting with it; an interview agent's waits for
      // "Record this answer". A line another folder has due for the agent goes in front (`message-leads.ts`).
      const sendBox = agent.kind === 'grilling' ? sendMessage : sendWithHeard;
      const typeBox = createTypeBox({
        onSend: (text) =>
          inTurn(async () => {
            const notSent = await sendLed(agent, text, (led) => sendBox(grillo, agent.id, led), (answer) => answer === undefined || answer.typed);
            if (notSent === undefined) typeBox.say('');
            else if (notSent.typed) typeBox.say(notSent.reason);
            else typeBox.giveBack(text, notSent.reason);
          }),
        onStop: () => void interruptAgent(grillo, agent.id).then((reason) => typeBox.say(reason ?? '')),
      });
      const helpers = document.createElement('div');
      helpers.className = 'terminal-helpers';
      helpers.append(quickReply.el, typeBox.el);
      el.append(panel, helpers);

      const statusHolder = statusPart.of(agent.id);
      statusHolder.append(status.el);
      statusHolder.hidden = false;
      const helpHolder = helpPart.of(agent.id);
      helpHolder.append(createFirstUseCard(() => prefs.dismissHelp()));

      function follow(now: Pick<AgentInfo, 'state' | 'asks'>): void {
        status.follow(now);
        quickReply.follow(now);
        typeBox.setWorking(now.state === undefined || now.state === 'working');
      }
      follow(agent);
      const stopFollowing = shell.onAgentTabs((list) => {
        const now = list.find((each) => each?.id === agent.id);
        if (now) follow(now);
      });
      // An agent whose page lists its changes names how many in its finished sentence.
      const stopCounting = CHANGES_SHOWN_FOR.includes(agent.kind)
        ? watchAgentChanges(grillo, agent.id, (changes) => status.showChanges(changes.length))
        : () => undefined;

      let fontToken = START_FONT_SIZE_TOKEN;
      let loaded = false;
      let disposed = false;
      function showPreferences(): void {
        if (disposed) return;
        const wanted = textSizeToken(prefs.textSize);
        if (wanted !== fontToken) {
          fontToken = wanted;
          view.setFontSizeToken(wanted);
        }
        status.showTextSize(prefs.textSize);
        helpHolder.hidden = !loaded || prefs.helpDismissed;
      }
      showPreferences();
      const stopPreferences = prefs.onChange(showPreferences);
      void prefs.loaded.then(() => {
        loaded = true;
        showPreferences();
      });

      return {
        shown() {
          view.open(screen);
          view.fit();
          terminal.syncSize();
          view.focus();
        },
        setInput: typeBox.setValue,
        dispose() {
          disposed = true;
          stopFollowing();
          stopCounting();
          stopPreferences();
          terminal.dispose();
          view.dispose();
        },
      };
    },
  };
  return [body, statusPart.panel, helpPart.panel];
}
