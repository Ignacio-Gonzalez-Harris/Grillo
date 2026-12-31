/**
 * The chat view (prototype `screen-chat-view`; PRD section 4.6 item 1, 4.5 item 5): the body of every chat agent's
 * tab. A head with the agent's kind, its state in words and one sentence, and a "⋯" menu; a conversation of message
 * bubbles with who and when, day lines, one line for the steps between messages and a working bubble (issue #349),
 * answers as a numbered single-choice list, permission cards that name the kind of step with "Allow once" and "Don't
 * allow" (issue #350, `permission-card.ts`); the message box of the terminal view, whose Send
 * reads Stop while a step runs; and, opened from the menu, the technical log under it: the agent's raw event stream,
 * read-only (a chat agent has no terminal). A terminal agent's tab (`GRILLO_AGENT_RUNTIME=terminal`) keeps the
 * built-in terminal body.
 *
 * When the agent cannot go on (issue #351, `cannot-go-on.ts`) a card says why, as the last thing in the conversation,
 * with one way on: "Start it again" once it stopped, "Try again" once a save to GitHub failed for want of a connection,
 * and, for an interview agent whose usage is used up, "Answer in a form". The message box is off meanwhile, with its
 * reason under it. A stopped agent's conversation stays readable until it is closed, and goes on in the same view once
 * it is started again. An interview agent's "⋯" menu also opens the answering form.
 *
 * Everything goes through the agent chat protocol's channels (`agent-chat:*`) with the tab's id, which the chat
 * agent shares. While an interview agent hears a recorded meeting, what was heard for the question takes the place of
 * the message box, with "Record this answer" (issue #352, `heard-area.ts`); "Or type the answer" brings the box back.
 * Any other agent keeps its box, and what it heard goes in front of the member's next message (issues #491, #540).
 */
import './chat-view.css';
import {
  CANNOT_GO_ON,
  readRelayMark,
  type ChatActionResult,
  type ChatAnswer,
  type ChatMessage,
  type ChatQuestionItem,
  type PermissionReach,
} from '../../../shared/agent-chat';
import type { AgentChange } from '../../../shared/agent-changes';
import type { AgentAsks, AgentInfo, AgentState } from '../../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { createSessionClient } from '../../../shared/session-ipc';
import { SETTINGS_SCREEN } from '../../app/navigation';
// The reason alone: Electron's "Error invoking remote method '…': Error: " in front means nothing to the member.
import { messageOf } from '../../app/plain-reason';
import { interruptAgent } from '../../components/terminal/agent-terminal';
import { kindWords, STATE_WORDS } from '../../components/terminal/status-line';
import { BOX_PLACEHOLDER, createTypeBox } from '../../components/terminal/type-box';
import { badge, button, iconButton, type BadgeTone, type Content } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { openMenu, popoverHost } from '../../theme/overlays';
import { FAILED_HAPPENED, START_AGAIN, technicalDetails } from '../agent-tab/agent-tabs';
import { sendLed } from '../agent-tab/message-leads';
import { terminalPanel } from '../agent-tab/terminal-panel';
import type { MountedPanel, TabPanel, TabPanelContext } from '../agent-tab/tab-panels';
import { OWN_TIME_SCREEN } from '../own-time/agent-panel';
import { ownTimeAgents, type OwnTimeAgents } from '../own-time/agents';
import { el } from '../own-time/view';
import { meetingController, type MeetingController } from '../meeting/meeting-controller';
import { renderPrdMarkdown } from '../prd/render';
import { shownMemberName } from '../support-agent/member-name';
import { isRelayReply } from '../support-agent/relay-replies';
import {
  ANSWER_IN_A_FORM,
  ANSWER_IN_A_FORM_INSTEAD,
  ASKED_TO_REPEAT,
  BOX_STOPPED,
  BOX_UNREACHABLE,
  cannotGoOnCard,
  CHECK_ONLINE,
  FAILED_AGAIN_ADVICE,
  FAILED_SENTENCE,
  FORM_MEANWHILE,
  NOT_CHECKED,
  NOTHING_LOST,
  OPEN_HELP,
  OPEN_SETTINGS,
  pausedBoxReason,
  pausedSentence,
  REPEAT_LAST_STEP,
  savedSentence,
  START_AGAIN_ADVICE,
  STARTED_AGAIN,
  STILL_UNREACHABLE,
  STOPPED_SENTENCE,
  textLink,
  TRY_AGAIN,
  UNREACHABLE_SENTENCE,
  usageBack,
  usageTitle,
  WRITE_NOW,
  type CannotGoOnCard,
} from './cannot-go-on';
import { extendChatAnswer } from './chat-answers';
import { followChatCards, sendLabelOf } from './chat-cards';
import { appChatLog, MAX_RAW_LINES, type ChatLog } from './chat-log';
import { createHeardArea, type HeardArea } from './heard-area';
import { AGENT_STOPPED, permissionCard, type PermissionCard, type PermissionRequest } from './permission-card';
import {
  ANSWER_HINT,
  CHANGE_THIS_ANSWER,
  dayLine,
  filingFoldLine,
  filingSummary,
  foldLine,
  folds,
  isSavedAnswer,
  readFilingBlock,
  reopenMessage,
  sameDay,
  savedNote,
  SOMETHING_ELSE,
  SOMETHING_ELSE_FIELD_HINT,
  SOMETHING_ELSE_HINT,
  stepsLine,
  timeOfDay,
  type FilingBlock,
} from './conversation';

/** Above the built-in terminal (priority 0), so every chat agent's tab shows the chat view. */
export const CHAT_VIEW_PRIORITY = 10;
/** The line a turn the member stopped ends with, in place of an error: the stop was theirs. */
export const STOPPED_STEP = 'You stopped this step. Write to the agent to go on.';
/** The "⋯" menu (prototype screen-chat-view, state agent-menu). */
export const MORE_FOR_AGENT = 'More for this agent';
export const SHOW_TECHNICAL_LOG = 'Show technical log';
export const HIDE_TECHNICAL_LOG = 'Hide technical log';
export const CLOSE_AGENT_ASKS = 'Close agent…';
/** The technical log (prototype screen-chat-view, state technical-log). */
export const TECHNICAL_LOG = 'Technical log';
export const TECHNICAL_LOG_LINE =
  'For troubleshooting. You never need to read this. It shows what goes between Grillo and Claude Code (the program the agent runs in); nothing can be typed here.';
export const COPY_LOG = 'Copy log';
const CLOSE_LOG = 'Close';
/** The head's sentence while the agent waits for the member, by what it waits for. */
export const WAITS_FOR_ANSWER = 'Choose an answer to its question.';
export const WAITS_FOR_PERMISSION = 'It asks your permission for one step.';
export const WAITS_FOR_MESSAGE = 'It waits for your message: write it below.';
/** The support agent's kind in words (prototype screen-support-agent-tab). */
const SUPPORT = 'Support';
const OWN_ANSWER_PLACEHOLDER = 'Write your own answer, then Send…';
/** The field under a question's picked "Something else" in a prompt sent with "Send answers" (prototype own-time form). */
const YOUR_ANSWER = 'Your answer';
const MEMBER = 'You';
/** The working bubble's words while no step says what it does. */
const WORKING = 'Working…';
/** The keys that move between a question's options: focus only, never an answer. */
const OPTION_MOVES: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
/** The number keys that pick an option, one to nine. */
const OPTION_NUMBER = /^[1-9]$/;
const QUESTION_WITHDRAWN = 'The agent withdrew this question.';
/** The separator of several picks for one question, as Claude Code's own question prompt joins them. */
const PICK_SEPARATOR = ', ';
/** The messages after which the agent's turn runs on: Grillo wrote to it, or it said something. */
const TURN_RUNS: ReadonlySet<ChatMessage['type']> = new Set(['user', 'init', 'assistant', 'working']);
/** The messages that end the agent's turn. */
const TURN_ENDS: ReadonlySet<ChatMessage['type']> = new Set(['result', 'failed']);
/** The messages after which the agent no longer runs the step it said it was on. */
const STEP_ENDS: ReadonlySet<ChatMessage['type']> = new Set(['user', 'question', 'permission', 'interrupted', 'result']);
/** The states in which the agent's Claude Code no longer runs: the stopped card shows. */
const ENDED_STATES: ReadonlySet<AgentState> = new Set(['stopped', 'failed']);
/** The head's tone where it differs from the agents row's (prototype screen-chat-view, agent-stopped, usage-limit). */
const HEAD_TONES: Partial<Record<AgentState, BadgeTone>> = { stopped: 'err', failed: 'err', paused: 'err' };
/** The longest wait a timer can hold; a reset time further off is read again on the next redraw. */
const LONGEST_TIMER_MS = 2_147_483_647;

/** "Something else" of one question in a prompt sent with "Send answers", and the field under it that holds its words. */
interface OwnField {
  option: HTMLButtonElement;
  field: HTMLInputElement;
  row: HTMLElement;
}

export interface ChatViewOptions {
  /** The chat log the view reads from; the app's own, started with the shell, by default. */
  log?(grillo: GrilloApi): ChatLog;
  /** The body of a terminal agent's tab; the built-in terminal by default. */
  terminal?: TabPanel;
  /** Which ticket an interview agent answers; the answering screens' own record by default. */
  answering?: Pick<OwnTimeAgents, 'ticketOf'>;
  /** The meeting the agent may hear; the window's own meeting controller by default. */
  meeting?: MeetingController;
}

/** The agent's kind in the words on screen (decision record for the UX redesign, section 1): "Interview agent". */
function agentName(agent: AgentInfo): string {
  return agent.kind === 'support' ? SUPPORT : kindWords(agent);
}

/** What the conversation is named for a screen reader: "Conversation with the interview agent". */
function conversationName(name: string): string {
  return `Conversation with ${name === SUPPORT ? name : `the ${name.toLowerCase()}`}`;
}

/** The line Grillo wrote into Claude Code's input for a message, as the technical log shows it. */
function writtenLine(text: string): string {
  return JSON.stringify({ type: 'user', message: { role: 'user', content: text } });
}

let mountCount = 0;

/** The note for a turn that ended with an error, with Claude Code's own words when it gave any. */
function turnError(text: string): string {
  return text.trim() === '' ? "The agent's turn ended with an error." : `The agent's turn ended with an error: ${text}`;
}

function errorNote(text: string): HTMLElement {
  return el('p', 'note err small', [text]);
}

/** Asks main and turns a rejected call into a refusal, so every action has one way to fail. */
async function act(call: () => Promise<ChatActionResult>): Promise<ChatActionResult> {
  try {
    return await call();
  } catch (error) {
    return { ok: false, reason: messageOf(error) };
  }
}

/**
 * The keys of one question's options (prototype screen-chat-view, state own-time): one option takes Tab at a time, the
 * arrow keys move focus between them and never answer, Enter or an option's number picks it. A held key picks once.
 */
function chooseByKeys(group: HTMLElement, choices: HTMLButtonElement[]): void {
  const tabTo = (chosen: HTMLButtonElement) =>
    choices.forEach((choice) => {
      choice.tabIndex = choice === chosen ? 0 : -1;
    });
  tabTo(choices[0]);
  group.addEventListener('focusin', (event) => {
    if (choices.includes(event.target as HTMLButtonElement)) tabTo(event.target as HTMLButtonElement);
  });
  group.addEventListener('keydown', (event) => {
    const at = choices.indexOf(event.target as HTMLButtonElement);
    if (at === -1 || event.ctrlKey || event.metaKey || event.altKey) return;
    const move = OPTION_MOVES[event.key];
    if (move !== undefined) {
      event.preventDefault();
      choices[(at + move + choices.length) % choices.length].focus();
      return;
    }
    const picked = event.key === 'Enter' ? choices[at] : OPTION_NUMBER.test(event.key) ? choices[Number(event.key) - 1] : undefined;
    if (picked === undefined) return;
    event.preventDefault();
    if (event.repeat || picked.disabled) return;
    picked.focus();
    picked.click();
  });
}

function mountChatView(
  root: HTMLElement,
  { agent, grillo, shell }: TabPanelContext,
  log: ChatLog,
  answering: Pick<OwnTimeAgents, 'ticketOf'>,
  meeting: MeetingController,
): MountedPanel {
  const name = agentName(agent);
  const stops: Unsubscribe[] = [];
  mountCount += 1;
  const logTitleId = `chat-log-title-${mountCount}`;

  // The head: the agent's kind, its state in words with one sentence, and the "⋯" menu.
  const statePill = el('span', 'chat-state');
  const stateSentence = el('span', 'muted');
  const status = el('span', 'row fill', [el('span', 'strong', [name]), statePill, stateSentence]);
  status.setAttribute('role', 'status');
  const more = iconButton('⋯', { name: MORE_FOR_AGENT, small: true, onClick: () => openAgentMenu() });
  const head = el('div', 'chat-head', [status, popoverHost(more, 'menu')]);

  const msgs = el('div', 'msgs');
  msgs.setAttribute('role', 'log');
  msgs.setAttribute('aria-label', conversationName(name));

  // The message box of the terminal view: Send, or Stop while a step runs.
  const typeBox = createTypeBox({ onSend: (value) => void sendBox(value), onStop: () => void stopStep() });
  const { input, action: send } = typeBox;

  // Why the box is off while the agent cannot go on, in words (prototype screen-chat-view, agent-stopped).
  const boxReason = el('p', 'reason');
  boxReason.id = `chat-box-reason-${mountCount}`;
  boxReason.hidden = true;
  const describedBy = { input: input.getAttribute('aria-describedby') ?? '', send: send.getAttribute('aria-describedby') ?? '' };

  // The technical log: under the message box, read-only, plain text.
  const logText = el('pre', 'tech-text');
  logText.tabIndex = 0;
  logText.setAttribute('aria-label', `${TECHNICAL_LOG}, read-only`);
  const logTitle = el('h4', 'fill', [TECHNICAL_LOG]);
  logTitle.id = logTitleId;
  const copyLog = copyButton(COPY_LOG, () => rawLines.map((line) => line.textContent ?? '').join('\n'));
  const technicalLog = el('div', 'card stack tech-log', [
    el('div', 'row', [logTitle, copyLog.root, button(CLOSE_LOG, { small: true, onClick: () => showLog(false) })]),
    el('p', 'muted', [TECHNICAL_LOG_LINE]),
    logText,
  ]);
  technicalLog.setAttribute('role', 'region');
  technicalLog.setAttribute('aria-labelledby', logTitleId);
  technicalLog.hidden = true;

  root.append(el('div', 'chat-view', [el('div', 'card chat', [head, msgs, typeBox.el, boxReason]), technicalLog]));

  const logShown = (): boolean => technicalLog.hidden !== true;

  function showLog(on: boolean): void {
    const focusWasInside = technicalLog.contains(document.activeElement);
    technicalLog.hidden = !on;
    if (on) {
      logText.scrollTop = logText.scrollHeight;
      logText.focus();
    } else if (focusWasInside) more.focus();
  }

  /** The ticket an interview agent answers; undefined for any other agent. */
  function interviewTicket() {
    return agent.kind === 'grilling' ? answering.ticketOf(agent.id) : undefined;
  }

  /** The answering form on the agent's ticket, as the Tickets page opens it; the agent keeps its state. */
  function openForm(): void {
    const ticket = interviewTicket();
    if (ticket !== undefined) shell.navigate(OWN_TIME_SCREEN, { project: ticket.project, ticket: String(ticket.number), way: 'form' });
  }

  function openAgentMenu(): void {
    openMenu(more, {
      name: MORE_FOR_AGENT,
      align: 'right',
      items: [
        { label: logShown() ? HIDE_TECHNICAL_LOG : SHOW_TECHNICAL_LOG, onSelect: () => showLog(!logShown()) },
        ...(interviewTicket() === undefined ? [] : [{ label: ANSWER_IN_A_FORM_INSTEAD, onSelect: openForm }]),
        ...(shell.closeAgent ? [{ label: CLOSE_AGENT_ASKS, danger: true, onSelect: () => shell.closeAgent?.(agent.id) }] : []),
      ],
    });
  }

  // What the head and the button follow: the agent's state from the agent list, and its turn from its messages.
  let state: AgentState = agent.state ?? 'working';
  let asks: AgentAsks | undefined = agent.asks;
  /** Whether the agent's turn runs: Grillo wrote to it or it spoke, and the turn has not ended since. */
  let turnRunning = false;
  /** The questions and permissions waiting for the member, newest last, by what they are. */
  const openAsks = new Map<string, 'question' | 'permission'>();
  /** What the step the agent runs now does, in its `working` message's words. */
  let stepSentence: string | undefined;
  /** Stop was pressed and the agent has not stopped yet: a second press, or a held key, sends nothing more. */
  let stopAsked = false;
  /** A message from the box is on its way: Send stays off until it is through. */
  let sending = false;
  let drawnHead = '';
  /** When a paused agent's usage comes back, as the agent list says; undefined when Claude Code gave no time. */
  let pausedUntil: string | undefined = agent.pausedUntil;
  /** The member chose to write to a paused agent whose reset time is not known ("try writing to it now"). */
  let writeAnyway = false;
  /** The live card of a failed save to GitHub, until "Try again" reached GitHub and asked the agent to repeat. */
  let unreachableCard: CannotGoOnCard | undefined;
  /** The live usage card, until the agent is no longer paused. */
  let usageCard: CannotGoOnCard | undefined;
  /** The redraw at the reset time, when the box opens again. */
  let pauseTimer: ReturnType<typeof setTimeout> | undefined;
  let pauseTimerAt: number | undefined;

  const ended = (): boolean => ENDED_STATES.has(state);
  const pausedBack = () => usageBack(pausedUntil, new Date());

  function headSentence(): string {
    if (state === 'stopped') return STOPPED_SENTENCE;
    if (state === 'failed') return FAILED_SENTENCE;
    if (state === 'paused') return pausedSentence(pausedBack(), new Date());
    if (unreachableCard !== undefined) return UNREACHABLE_SENTENCE;
    if (state === 'working') return stepSentence ?? STATE_WORDS.working.sentence;
    if (state !== 'needs-you') return (STATE_WORDS[state] ?? STATE_WORDS.working).sentence;
    if (asks !== 'choice') return WAITS_FOR_MESSAGE;
    return [...openAsks.values()].at(-1) === 'permission' ? WAITS_FOR_PERMISSION : WAITS_FOR_ANSWER;
  }

  function drawHead(): void {
    const { words, tone } = STATE_WORDS[state] ?? STATE_WORDS.working;
    const sentence = headSentence();
    const shownTone = HEAD_TONES[state] ?? tone;
    // Drawn only when it changes, so a screen reader hears each state once.
    const key = JSON.stringify([words, shownTone, sentence]);
    if (key === drawnHead) return;
    drawnHead = key;
    statePill.replaceChildren(badge(words, shownTone));
    stateSentence.textContent = sentence;
  }

  /** The paused agent's box opens at the reset time: the view draws itself again then. */
  function wakeAtReset(): void {
    const at = state === 'paused' ? pausedBack().time?.getTime() : undefined;
    if (at === pauseTimerAt) return;
    clearTimeout(pauseTimer);
    pauseTimerAt = undefined;
    const wait = at === undefined ? undefined : at - Date.now();
    if (wait === undefined || wait <= 0 || wait > LONGEST_TIMER_MS) return;
    pauseTimerAt = at;
    // Armed again on the redraw it causes: a clock set back meanwhile makes it fire before the time has come.
    pauseTimer = setTimeout(() => {
      pauseTimerAt = undefined;
      draw();
    }, wait);
  }

  /** Why the member cannot write to the agent now, or undefined when they can. */
  function boxBlocked(): string | undefined {
    if (ended()) return BOX_STOPPED;
    if (state === 'paused') {
      const back = pausedBack();
      const over = back.time !== undefined && Date.now() >= back.time.getTime();
      if (!over && !writeAnyway) return pausedBoxReason(back);
    }
    return unreachableCard === undefined ? undefined : BOX_UNREACHABLE;
  }

  /** Stop while a step runs and nothing waits for the member; otherwise Send, under the label a card asks for. */
  function drawBox(): void {
    const stepRuns = state === 'working' && turnRunning;
    if (!stepRuns) stopAsked = false;
    typeBox.setSendLabel(sendLabelOf(agent.id));
    typeBox.setWorking(stepRuns);
    const blocked = boxBlocked();
    // A box that cannot be written to is off, with its reason under it; Stop still stops a step that runs.
    input.disabled = blocked !== undefined;
    send.disabled = sending || (blocked !== undefined && !stepRuns);
    boxReason.textContent = blocked ?? '';
    boxReason.hidden = blocked === undefined;
    input.setAttribute('aria-describedby', blocked === undefined ? describedBy.input : `${describedBy.input} ${boxReason.id}`.trim());
    send.setAttribute('aria-describedby', blocked === undefined ? describedBy.send : `${describedBy.send} ${boxReason.id}`.trim());
    // A card that asks something of the member is the main action meanwhile: Send, relabelled for it, is not.
    send.classList.toggle('primary', !stepRuns && blocked === undefined && sendLabelOf(agent.id) === undefined);
    // What was heard in a meeting stands in the box's place until the member chooses to type.
    typeBox.el.hidden = heard.shown();
    drawWorking(stepRuns);
    wakeAtReset();
  }

  // The working bubble (prototype screen-chat-view, state working): the last thing in the conversation while a step
  // runs, saying what the step does. The head already reads it out, so the bubble is not a second status.
  const workingWords = el('span', '');
  const workingBubble = el('div', 'working-bubble', [
    el('p', 'who', [name]),
    el('p', 'loading-line', [el('span', 'spinner'), workingWords]),
  ]);
  workingBubble.querySelector('.spinner')?.setAttribute('aria-hidden', 'true');

  function drawWorking(stepRuns: boolean): void {
    if (!stepRuns) {
      workingBubble.remove();
      return;
    }
    workingWords.textContent = stepSentence === undefined ? WORKING : `${WORKING} ${stepSentence}`;
    if (workingBubble.parentNode !== msgs) {
      msgs.append(workingBubble);
      msgs.scrollTop = msgs.scrollHeight;
    }
  }

  function draw(): void {
    drawHead();
    heard.draw();
    drawBox();
  }

  /** Moves the turn, the open requests and the step on by one message. */
  function track(message: ChatMessage): void {
    if (TURN_RUNS.has(message.type)) turnRunning = true;
    else if (TURN_ENDS.has(message.type)) turnRunning = false;
    if (message.type === 'question' || message.type === 'permission') openAsks.set(message.id, message.type);
    else if (message.type === 'answered' || message.type === 'cancelled') openAsks.delete(message.id);
    else if (message.type === 'user' || message.type === 'assistant' || message.type === 'init') openAsks.clear();
    if (message.type === 'working') stepSentence = message.sentence;
    else if (STEP_ENDS.has(message.type)) stepSentence = undefined;
  }

  async function stopStep(): Promise<void> {
    if (stopAsked) return;
    stopAsked = true;
    const refused = await interruptAgent(grillo, agent.id);
    if (refused !== undefined) stopAsked = false;
    typeBox.say(refused ?? '');
  }

  /** The agent as last listed: its exit code and last lines go into the stopped card's technical details. */
  let listedAgent: AgentInfo = agent;
  /** The conversation is drawn: from then on a change of state may place or take away a card. */
  let ready = false;
  /** "Start it again" was pressed and the agent's new state has not come yet: the focus follows that state. */
  let restartPressed = false;
  /** The agent was started again from its card: the box takes the focus once it is drawn open. */
  let focusBoxOnDraw = false;

  // What was heard in a meeting, in the box's place (issue #352); it guards the box with the keys followed below.
  const heard: HeardArea = createHeardArea({
    agentId: agent.id,
    grillo,
    controller: meeting,
    // Only an interview agent records answers; any other agent keeps its box (issue #540).
    interview: agent.kind === 'grilling',
    keys: root,
    box: input,
    available: () => boxBlocked() === undefined,
    focusBox: () => focusBoxGuarded(),
    changed: () => drawBox(),
  });
  // Never shown with the box's own reason: the area shows only while the box could be written to.
  boxReason.after(heard.el);
  typeBox.el.append(heard.back);

  stops.push(
    shell.onAgentTabs((list) => {
      const now = list.find((each) => each?.id === agent.id);
      if (now === undefined) return;
      const was = state;
      listedAgent = now;
      state = now.state ?? 'working';
      asks = now.asks;
      pausedUntil = now.pausedUntil;
      if (ready) followState(was);
      draw();
      if (focusBoxOnDraw) {
        focusBoxOnDraw = false;
        input.focus();
      }
    }),
  );
  draw();

  /** Adds to the end of the conversation, above the working bubble. */
  function show(node: HTMLElement): void {
    msgs.insertBefore(node, workingBubble.parentNode === msgs ? workingBubble : null);
    msgs.scrollTop = msgs.scrollHeight;
  }

  /** The day lines drawn, each with the moment it stands for, so their words can be read again on another day. */
  const dayLines: Array<{ line: HTMLElement; at: Date }> = [];
  let lastShownAt: Date | undefined;

  /** Words every day line as read now: a line drawn yesterday as "Today" reads "Yesterday". */
  function wordDayLines(): void {
    const now = new Date();
    dayLines.forEach(({ line, at }) => {
      line.textContent = dayLine(at, now);
    });
  }

  function markDay(at: Date): void {
    if (lastShownAt !== undefined && sameDay(lastShownAt, at)) return;
    lastShownAt = at;
    const line = el('p', 'chat-event day');
    dayLines.push({ line, at });
    wordDayLines();
    show(line);
  }

  /** The kinds of the steps the agent took since the last thing shown, in order, and when the last one came. */
  const steps: PermissionReach[] = [];
  let lastStepAt = new Date();
  /**
   * The steps that wait for the member's permission, by request id. Claude Code names a step before it asks to run it,
   * so the step leaves the count when the request comes, and is counted again only once the member allows it: a step
   * refused or withdrawn never ran.
   */
  const stepsAsked = new Map<string, PermissionReach>();

  function countStep(step: PermissionReach, at: Date): void {
    steps.push(step);
    lastStepAt = at;
  }

  /** Takes the step a permission request asks about out of the count; the driver sorts both the same way. */
  function holdAskedStep({ id, reach = 'runs' }: Extract<ChatMessage, { type: 'permission' }>): void {
    const at = steps.lastIndexOf(reach);
    if (at === -1) return;
    steps.splice(at, 1);
    stepsAsked.set(id, reach);
  }

  /** The member answered permission request `id`: an allowed step counts from now on, a refused one never. */
  function settleAskedStep(id: string, allowed: boolean): void {
    const step = stepsAsked.get(id);
    stepsAsked.delete(id);
    if (step !== undefined && allowed) countStep(step, new Date());
  }

  /** The one plain line for the steps taken since the last message, once something follows them. */
  function showSteps(): void {
    if (steps.length === 0) return;
    const counts = new Map<PermissionReach, number>();
    steps.forEach((step) => counts.set(step, (counts.get(step) ?? 0) + 1));
    const line = el('p', 'chat-event', [stepsLine(counts)]);
    steps.length = 0;
    markDay(lastStepAt);
    show(line);
  }

  /** Shows what came at `at`: after the steps taken before it, under the line of its day. */
  function showAt(node: HTMLElement, at: Date): void {
    showSteps();
    markDay(at);
    show(node);
  }

  function timeOf(at: Date): HTMLElement {
    const time = el('time', '', [timeOfDay(at)]);
    time.dateTime = at.toISOString();
    return time;
  }

  function bubble(who: Array<Node | string>, body: Array<Node | string>, at: Date, mine = false): HTMLElement {
    return el('div', mine ? 'bubble me' : 'bubble', [el('p', 'who', [...who, timeOf(at)]), ...body]);
  }

  const text = (value: string) => el('p', 'chat-text', [value]);

  /**
   * What the agent wrote, with its lists, bold text and line breaks, drawn by the PRD page's renderer under its rule:
   * raw HTML shows as text, and a link keeps its target only for the web, mail or a place in the page.
   */
  function agentText(value: string): HTMLElement {
    const body = el('div', 'chat-md');
    body.innerHTML = renderPrdMarkdown(value);
    return body;
  }

  /** A text folded behind one line, opened in place. */
  function folded(line: string, value: string): HTMLDetailsElement {
    return el('details', 'fold', [el('summary', '', [line]), text(value)]);
  }

  /** A person's message: as it is, or, past ten lines, its first line with the whole message folded under it. */
  function personText(value: string): HTMLElement[] {
    if (!folds(value)) return [text(value)];
    const firstLine = text(value.split(/\r?\n/, 1)[0]);
    const whole = folded(foldLine(value), value);
    whole.addEventListener('toggle', () => {
      firstLine.hidden = whole.open;
    });
    return [firstLine, whole];
  }

  /** The Add material form's block the agent was started with, as the member handed it in. */
  function filingBubble(block: FilingBlock, at: Date): HTMLElement {
    const material = folds(block.text) ? folded(filingFoldLine(block), block.text) : text(block.text);
    return bubble([MEMBER], [text(filingSummary(block)), material], at, true);
  }

  /** The green note for an answer the agent reported it saved, with "Change this answer" when it named the question. */
  function savedAnswerNote(change: AgentChange): HTMLElement {
    const note = el('div', 'note ok row', [el('span', 'fill', [savedNote(change)])]);
    note.setAttribute('role', 'status');
    const message = reopenMessage(change);
    if (message === undefined) return note;
    const reopen = button(CHANGE_THIS_ANSWER, {
      small: true,
      onClick: () => {
        // One press sends one message: the button stays off while it is on its way and once it went.
        if (reopen.disabled) return;
        reopen.disabled = true;
        void act(() => grillo.invoke('agent-chat:send', { id: agent.id, text: message })).then((result) => {
          if (result.ok) return;
          reopen.disabled = false;
          show(errorNote(`Not sent: ${result.reason}`));
        });
      },
    });
    note.append(reopen);
    return note;
  }

  // A question answered with "Something else": the next Send is its answer.
  let ownAnswer: { id: string; sending(): void; done(): void; failed(reason: string): void; dropped(): void } | undefined;
  /** The questions drawn so far, so each question's text has an id of its own to name its options by. */
  let questionCount = 0;
  /** The keys down in this view now, by the physical key (its `code`). */
  const keysDown = new Set<string>();
  /**
   * The keys that were down when "Something else" moved focus to the box or to its own field: each one's repeats do
   * nothing until that key itself is let go (or pressed afresh, when its letting go was missed), however other keys come
   * and go meanwhile; so
   * do the repeats of a key whose press this view never saw. A held Enter must never send what the box holds as the
   * answer. A pick with the mouse holds no key.
   */
  const keysOfThePick = new Set<string>();
  const keyOf = (event: KeyboardEvent) => event.code || event.key;
  root.addEventListener(
    'keydown',
    (event) => {
      const key = keyOf(event);
      if (!event.repeat) {
        keysOfThePick.delete(key);
        keysDown.add(key);
        return;
      }
      // Held since the pick, or held with no press this view saw: either may be the key that picked.
      const mayBeThePick = keysOfThePick.has(key) || (keysOfThePick.size > 0 && !keysDown.has(key));
      if (!mayBeThePick) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  root.addEventListener(
    'keyup',
    (event) => {
      keysDown.delete(keyOf(event));
      keysOfThePick.delete(keyOf(event));
    },
    true,
  );

  /** Gives `field` the keyboard: a key down now (it moved the focus) must not type or send there. */
  function focusGuarded(field: HTMLElement): void {
    keysDown.forEach((key) => keysOfThePick.add(key));
    field.focus();
  }

  /** Gives the message box the keyboard, guarded against a key still held. */
  function focusBoxGuarded(): void {
    focusGuarded(input);
  }

  /** How to take away the buttons of each question and permission shown, should Claude Code withdraw it. */
  const withdrawals = new Map<string, () => void>();
  /** How to take away the buttons of each question and permission still waiting, should the agent stop. */
  const endings = new Map<string, () => void>();
  /** Why Claude Code ended, when it ended badly: the tab says it once the chat has gone. */
  let failure: string | undefined;
  /** The member stopped the step: the turn's end that follows is that stop, not an error. */
  let stoppedByMember = false;
  /** A plain line in the chat: the member's own stop of a step. */
  const plainNote = (words: string) => el('p', 'note small chat-text', [words]);

  /** The "Something else" of question `id` no longer waits for the next message: its mark goes, and the box's hint. */
  function forgetOwnAnswer(id: string): void {
    if (ownAnswer?.id !== id) return;
    ownAnswer.dropped();
    ownAnswer = undefined;
    input.placeholder = BOX_PLACEHOLDER;
  }

  /**
   * A clickable-options question (prototype screen-chat-view, state own-time): each question is a numbered list, one
   * radio group named by the question (a group of check boxes when it takes several picks), ending with "Something
   * else". A single question is answered by one pick, and its "Something else" answer is the next message; a prompt
   * with several questions, or one that takes several picks, is sent with "Send answers" once each has a pick, and a
   * picked "Something else" there opens a field under its question for its own words. An answer goes once:
   * while it is on its way and once it went, every option is off, and the chosen one stays checked.
   */
  function questionBubble(id: string, questions: ChatQuestionItem[], at: Date): HTMLElement {
    const oneClick = questions.length === 1 && !questions[0].multiSelect;
    /** What is picked for each question, by its place in the prompt: the button and the agent's own label. */
    const picks: Array<Array<{ option: HTMLButtonElement; label: string }>> = questions.map(() => []);
    /** Each question's "Something else" with its own field, by its place, in a prompt sent with "Send answers". */
    const owns: Array<OwnField | undefined> = [];
    const optionButtons: HTMLButtonElement[] = [];
    const problem = el('div', '');
    /** An answer is on its way or went: a second press, or a held key, sends nothing more. Only a refusal clears it. */
    let answering = false;
    questionCount += 1;

    const ownPicked = (part: number) => picks[part].some(({ option }) => option === owns[part]?.option);
    /** The words of question `part`'s answer: its picks in order, "Something else" as the member wrote it. */
    const answerOf = (part: number) =>
      picks[part].map(({ option, label }) => (option === owns[part]?.option ? owns[part].field.value.trim() : label)).join(PICK_SEPARATOR);
    /** Each question has a pick, and a picked "Something else" has words. */
    const everyQuestionPicked = () =>
      picks.every((picked, part) => picked.length > 0 && (!ownPicked(part) || owns[part]?.field.value.trim() !== ''));
    const check = (chosen: readonly HTMLButtonElement[]) =>
      optionButtons.forEach((option) => option.setAttribute('aria-checked', String(chosen.includes(option))));
    const lock = (locked: boolean) => {
      optionButtons.forEach((option) => {
        option.disabled = locked;
      });
      owns.forEach((own) => {
        if (own !== undefined) own.field.disabled = locked;
      });
      sendAnswers.disabled = locked || !everyQuestionPicked();
    };
    const finish = (chosen: HTMLButtonElement[]) => {
      lock(true);
      forgetOwnAnswer(id);
      check(chosen);
      endings.delete(id);
    };
    const fail = (reason: string) => problem.replaceChildren(errorNote(`The answer was not sent: ${reason}`));

    /** Sends exactly the agent's own answer through the agent chat's answer path, once. */
    async function answer(option: ChatAnswer, chosen: HTMLButtonElement[]): Promise<void> {
      if (answering) return;
      answering = true;
      const focusWasHere = optionButtons.includes(document.activeElement as HTMLButtonElement);
      lock(true);
      const result = await act(() => grillo.invoke('agent-chat:answer', { id, option }));
      if (result.ok) {
        finish(chosen);
        // Focus stays on the answered question, never in the message box: a key still held must not type or send there.
        if (focusWasHere) chosen[0]?.parentElement?.focus();
        return;
      }
      answering = false;
      lock(false);
      fail(result.reason);
      if (focusWasHere) chosen[0]?.focus();
    }

    const sendAnswers = button('Send answers', {
      small: true,
      variant: 'primary',
      disabled: true,
      onClick: () => {
        if (!everyQuestionPicked()) return;
        const joined = Object.fromEntries(questions.map(({ question }, part) => [question, answerOf(part)]));
        const option: ChatAnswer = questions.length === 1 ? joined[questions[0].question] : joined;
        void answer(option, picks.flatMap((picked) => picked.map(({ option: chosen }) => chosen)));
      },
    });

    function optionButton(number: number, label: string, description: string, role: 'radio' | 'checkbox') {
      const option = el('button', 'opt', [el('span', 'strong', [`${number}. ${label}`]), el('span', 'small', [description])]);
      option.type = 'button';
      option.setAttribute('role', role);
      option.setAttribute('aria-checked', 'false');
      optionButtons.push(option);
      return option;
    }

    /** A pick in a prompt sent with "Send answers": one per question, or any number when it takes several. */
    function pick(part: number, multiSelect: boolean, option: HTMLButtonElement, label: string, choices: HTMLButtonElement[]) {
      const picked = picks[part];
      const others = picked.filter((each) => each.option !== option);
      if (!multiSelect) picks[part] = [{ option, label }];
      else picks[part] = others.length < picked.length ? others : [...picked, { option, label }];
      choices.forEach((each) => each.setAttribute('aria-checked', String(picks[part].some((chosen) => chosen.option === each))));
      // A picked "Something else" shows its field under the question; picked away, its words no longer count.
      const own = owns[part];
      if (own !== undefined) own.row.hidden = !ownPicked(part);
      sendAnswers.disabled = !everyQuestionPicked();
    }

    /**
     * "Something else" of a question in a prompt sent with "Send answers": its own one-line field under the question,
     * shown while it is picked, whose words are that question's answer (the message box holds one answer only).
     */
    function ownOption(part: number, number: number, multiSelect: boolean, choices: HTMLButtonElement[]): OwnField {
      const option = optionButton(number, SOMETHING_ELSE, SOMETHING_ELSE_FIELD_HINT, multiSelect ? 'checkbox' : 'radio');
      const field = el('input', '');
      field.type = 'text';
      const row = el('label', 'own-answer', [YOUR_ANSWER, field]);
      row.hidden = true;
      field.addEventListener('input', () => {
        sendAnswers.disabled = answering || !everyQuestionPicked();
      });
      option.addEventListener('click', () => {
        pick(part, multiSelect, option, '', choices);
        // The key that picked it may still be down: its repeats must not type in the field.
        if (ownPicked(part)) focusGuarded(field);
      });
      return { option, field, row };
    }

    const blocks = questions.flatMap(({ question, options, multiSelect }, part) => {
      const choices = options.map(({ label, description }, place) =>
        optionButton(place + 1, label, description, multiSelect ? 'checkbox' : 'radio'),
      );
      choices.forEach((option, place) => {
        const { label } = options[place];
        option.addEventListener('click', () => (oneClick ? void answer(label, [option]) : pick(part, multiSelect, option, label, choices)));
      });
      if (!oneClick) {
        const ownField = ownOption(part, choices.length + 1, multiSelect, choices);
        owns[part] = ownField;
        choices.push(ownField.option);
      } else {
        const own = optionButton(choices.length + 1, SOMETHING_ELSE, SOMETHING_ELSE_HINT, 'radio');
        own.addEventListener('click', () => {
          if (ownAnswer !== undefined && ownAnswer.id !== id) forgetOwnAnswer(ownAnswer.id);
          check([own]);
          ownAnswer = {
            id,
            sending: () => {
              answering = true;
              lock(true);
            },
            done: () => finish([own]),
            failed: (reason) => {
              answering = false;
              lock(false);
              fail(reason);
            },
            dropped: () => check([]),
          };
          input.placeholder = OWN_ANSWER_PLACEHOLDER;
          // The answer is typed in the box, which comes back in the place of what was heard; the heard words stay
          // held. The key that picked it may still be down: its repeats must not type or send in the box.
          if (heard.shown()) heard.typeInstead();
          else focusBoxGuarded();
        });
        choices.push(own);
      }
      const named = el('p', 'chat-text strong', [question]);
      named.id = `chat-question-${mountCount}-${questionCount}-${part}`;
      const group = el('div', 'options', choices);
      group.setAttribute('role', multiSelect ? 'group' : 'radiogroup');
      group.setAttribute('aria-labelledby', named.id);
      // Out of the Tab order: focus lands here once the question is answered.
      group.tabIndex = -1;
      chooseByKeys(group, choices);
      const ownRow = owns[part]?.row;
      return ownRow === undefined ? [named, group] : [named, group, ownRow];
    });

    const answerRow = oneClick ? el('p', 'hint small', [ANSWER_HINT]) : el('div', 'row', [sendAnswers]);
    withdrawals.set(id, () => {
      blocks.filter((block) => block.classList.contains('options') || block.classList.contains('own-answer')).forEach((block) => block.remove());
      answerRow.remove();
      forgetOwnAnswer(id);
      problem.replaceChildren(el('p', 'small muted', [QUESTION_WITHDRAWN]));
    });
    endings.set(id, () => {
      answering = true;
      lock(true);
      answerRow.remove();
      forgetOwnAnswer(id);
      problem.replaceChildren(el('p', 'small muted', [AGENT_STOPPED]));
    });
    return bubble([name], [...blocks, answerRow, problem], at);
  }

  /** The permission cards shown, by request id, so the agent's word that one was answered reaches it. */
  const permissionCards = new Map<string, PermissionCard>();
  let permissionCount = 0;

  /** A permission request as its card (issue #350); `allow` and `deny` answer this one request only. */
  function permissionCardOf(request: PermissionRequest): HTMLElement {
    permissionCount += 1;
    const { id } = request;
    const card = permissionCard(request, {
      sentenceId: `chat-permission-${mountCount}-${permissionCount}`,
      answer: (channel) => act(() => grillo.invoke(channel, { id })),
      answered: (allowed) => {
        endings.delete(id);
        settleAskedStep(id, allowed);
      },
    });
    permissionCards.set(id, card);
    withdrawals.set(id, () => {
      settleAskedStep(id, false);
      card.withdraw();
    });
    endings.set(id, () => {
      settleAskedStep(id, false);
      card.agentStopped();
    });
    return card.el;
  }

  /** The agent stopped: every question and permission still waiting loses its buttons, and nothing waits any more. */
  function endWaitingRequests(): void {
    endings.forEach((end) => end());
    endings.clear();
    withdrawals.clear();
    permissionCards.clear();
    openAsks.clear();
    turnRunning = false;
    stepSentence = undefined;
  }

  /** A card that turned the box off takes the focus the box had, so a key still held there presses nothing. */
  function takeFocusFromBox(card: HTMLElement): void {
    if (!replaying && document.activeElement === input) card.focus();
  }

  const copyOf = (details: () => string) => copyButton('Copy', details).root;

  /** The stopped card shown now, and the facts it was drawn from, so it is drawn again only when they change. */
  let endCard: { card: CannotGoOnCard; drawn: string } | undefined;
  /** The agent ended: the next time it is sent its first message, that is the start-up line, not the member's. */
  let startLineDue = false;
  /** The changes the agent reported, for the sentence about what is saved. */
  const reported: AgentChange[] = [];

  /** "Start it again": the agent's own restart path, once; a refusal says why on the card. */
  async function startAgain(card: CannotGoOnCard): Promise<void> {
    card.say('');
    restartPressed = true;
    try {
      await grillo.invoke('agents:restart', { id: agent.id });
    } catch (error) {
      card.say(messageOf(error));
    }
  }

  /** The stopped card (prototype screen-chat-view, agent-stopped): the last thing in the conversation. */
  function stoppedCard(): CannotGoOnCard {
    const failed = state === 'failed';
    const help: Content = shell.openHelp === undefined ? [] : [' If it keeps stopping, ', textLink(OPEN_HELP, () => shell.openHelp?.()), '.'];
    const details = technicalDetails(listedAgent, []);
    const card: CannotGoOnCard = cannotGoOnCard({
      happened: failed ? FAILED_HAPPENED : CANNOT_GO_ON.stopped.text,
      advice: [`${savedSentence(reported)} ${failed ? FAILED_AGAIN_ADVICE : START_AGAIN_ADVICE}`, ...help],
      wayOn: { label: START_AGAIN, run: () => startAgain(card) },
      details,
      copy: copyOf,
    });
    return card;
  }

  /** Places, redraws or takes away the stopped card, and settles the usage card once the agent is no longer paused. */
  function followState(was: AgentState): void {
    if (was === 'paused' && state !== 'paused') {
      usageCard?.settle();
      usageCard = undefined;
    }
    if (ended()) {
      const drawn = JSON.stringify([state, listedAgent.exitCode, listedAgent.lastLines]);
      if (endCard?.drawn === drawn) return;
      endWaitingRequests();
      startLineDue = true;
      unreachableCard?.settle();
      unreachableCard = undefined;
      usageCard?.settle();
      usageCard = undefined;
      const previous = endCard;
      endCard = { card: stoppedCard(), drawn };
      // The pressed button is turned off while the restart runs, which takes the focus off it: the card keeps it.
      const focusWasInside = previous?.card.el.contains(document.activeElement) === true || restartPressed;
      restartPressed = false;
      if (previous === undefined) showAt(endCard.card.el, new Date());
      else previous.card.el.replaceWith(endCard.card.el);
      if (focusWasInside) endCard.card.el.focus();
      else takeFocusFromBox(endCard.card.el);
      return;
    }
    if (endCard !== undefined) {
      // Started again: the card goes, and the conversation goes on in the same view.
      focusBoxOnDraw = endCard.card.el.contains(document.activeElement) || restartPressed;
      restartPressed = false;
      endCard.card.el.remove();
      endCard = undefined;
      const line = el('p', 'chat-event', [STARTED_AGAIN]);
      showAt(line, new Date());
    }
  }

  /** The usage card (prototype screen-chat-view, usage-limit): until when, and the form for an interview agent. */
  function usageCardOf(message: Extract<ChatMessage, { type: 'usage' }>): HTMLElement {
    usageCard?.settle();
    writeAnyway = false;
    const back = usageBack(message.resetsAt, new Date());
    const ticket = interviewTicket();
    const goesOn = ticket === undefined ? `The agent can go on ${back.at}.` : FORM_MEANWHILE;
    const anyway: Content =
      back.time === undefined
        ? [
            ' You can also ',
            textLink(WRITE_NOW, () => {
              writeAnyway = true;
              // The whole view: in a meeting, what was heard may now take the box's place.
              draw();
              input.focus();
            }),
            '.',
          ]
        : [];
    const card = cannotGoOnCard({
      happened: usageTitle(back),
      advice: [`${savedSentence(reported)} ${goesOn}`, ...anyway],
      wayOn: ticket === undefined ? undefined : { label: ANSWER_IN_A_FORM, run: openForm },
      details: message.details,
      copy: copyOf,
    });
    usageCard = card;
    return card.el;
  }

  /** "Try again": Grillo's own check of GitHub first, then one plain message asking the agent to repeat its last step. */
  async function tryAgain(card: CannotGoOnCard): Promise<void> {
    card.say('');
    let reach: string;
    try {
      reach = (await grillo.invoke('tools:check', { force: true })).githubReach;
    } catch (error) {
      card.say(`Grillo could not check GitHub, so nothing was sent to the agent: ${messageOf(error)}`);
      return;
    }
    if (reach !== 'reached') {
      card.say(reach === 'unreachable' ? STILL_UNREACHABLE : NOT_CHECKED);
      return;
    }
    const sent = await act(() => grillo.invoke('agent-chat:send', { id: agent.id, text: REPEAT_LAST_STEP }));
    if (!sent.ok) {
      card.say(`GitHub answers again, but the message to the agent was not sent: ${sent.reason}`);
      return;
    }
    card.settle(ASKED_TO_REPEAT);
    if (unreachableCard === card) unreachableCard = undefined;
    draw();
  }

  /** The unreachable card (prototype screen-chat-view, store-unreachable): nothing the member wrote is lost. */
  function unreachableCardOf(message: Extract<ChatMessage, { type: 'unreachable' }>): HTMLElement | undefined {
    // One live card at a time: a second failed step while it shows says nothing new.
    if (unreachableCard !== undefined) return undefined;
    const settings: Content = shell.hasScreen?.(SETTINGS_SCREEN) === false
      ? []
      : [' If it is online, ', textLink(OPEN_SETTINGS, () => shell.navigate(SETTINGS_SCREEN)), ' to see whether GitHub is connected.'];
    const details = `${message.command}\n${message.details}`;
    const card: CannotGoOnCard = cannotGoOnCard({
      happened: CANNOT_GO_ON.unreachable.text,
      advice: [`${savedSentence(reported)} ${NOTHING_LOST} ${CHECK_ONLINE}`, ...settings],
      wayOn: { label: TRY_AGAIN, run: () => tryAgain(card) },
      details,
      copy: copyOf,
    });
    unreachableCard = card;
    return card.el;
  }

  /**
   * A card shown live takes the keyboard focus, so a screen reader and the keyboard land on it, only while its page is
   * on screen and the member is not typing: focus in a text field stays there.
   */
  function offerFocus(card: HTMLElement): void {
    if (replaying || !root.isConnected) return;
    const active = document.activeElement;
    const typing = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || (active as HTMLElement | null)?.isContentEditable === true;
    if (!typing) card.focus();
  }

  /**
   * The badge of a relayed message: the mark carries the member's login, the screen shows their name once GitHub has
   * said it (decision on issue #355). The login stays when GitHub gives no name or cannot be asked.
   */
  function relayBadge(login: string): HTMLElement {
    const words = (who: string) => `from Support, for ${who}`;
    const pill = badge(words(login), 'info');
    void shownMemberName(grillo, login).then((name) => {
      pill.textContent = words(name);
    });
    return pill;
  }

  function render(message: ChatMessage, at: Date): HTMLElement | undefined {
    switch (message.type) {
      case 'assistant': {
        const body = agentText(message.text);
        const answer = bubble([name], [body], at);
        extendChatAnswer({ bubble: answer, body }, agent);
        return answer;
      }
      case 'user': {
        // Grillo's own word to Support about a relay is not the member's: the relay card's note already says it.
        if (agent.kind === 'support' && isRelayReply(message.text)) return undefined;
        const relayed = readRelayMark(message.text);
        return relayed
          ? bubble([relayBadge(relayed.member)], personText(relayed.text), at, true)
          : bubble([MEMBER], personText(message.text), at, true);
      }
      case 'question':
        return questionBubble(message.id, message.questions, at);
      case 'permission':
        return permissionCardOf(message);
      case 'result': {
        const stopped = stoppedByMember;
        stoppedByMember = false;
        if (stopped) return plainNote(STOPPED_STEP);
        if (!message.isError) return undefined;
        // A card that says why the agent cannot go on is the one problem shown: the turn's error joins its details.
        const live = usageCard ?? unreachableCard;
        if (live === undefined) return errorNote(turnError(message.text));
        if (message.text.trim() !== '') live.addDetails(message.text);
        return undefined;
      }
      case 'interrupted':
        stoppedByMember = true;
        return undefined;
      case 'usage':
        return usageCardOf(message);
      case 'unreachable':
        return unreachableCardOf(message);
      case 'error':
        return errorNote(message.message);
      case 'failed':
        // The stopped card says it, with these lines in its technical details, once the agent is listed as stopped.
        failure = message.message;
        startLineDue = true;
        return undefined;
      case 'cancelled':
        withdrawals.get(message.id)?.();
        withdrawals.delete(message.id);
        endings.delete(message.id);
        permissionCards.delete(message.id);
        return undefined;
      case 'answered':
        permissionCards.get(message.id)?.answeredElsewhere();
        permissionCards.delete(message.id);
        withdrawals.delete(message.id);
        endings.delete(message.id);
        return undefined;
      case 'working':
      case 'init':
        return undefined;
    }
  }

  /** The raw lines on screen, oldest first, trimmed to the log's cap so a long run never grows the tab. */
  const rawLines: HTMLElement[] = [];
  function addRaw(line: string): void {
    // Plain text: whatever the line holds is shown as it is, never read as markup.
    const node = el('span', 'raw-line', [line]);
    logText.append(node, '\n');
    rawLines.push(node);
    if (rawLines.length > MAX_RAW_LINES) {
      const oldest = rawLines.shift();
      oldest?.nextSibling?.remove();
      oldest?.remove();
    }
    if (logShown()) logText.scrollTop = logText.scrollHeight;
  }

  /**
   * The start-up line: the message Grillo wrote into the agent when it started it, which is the first one the log holds
   * when the view first reads it (the member can write only once the view is there). It goes to the technical log, not
   * into the conversation; when it is the Add material form's block, the conversation shows the material the member
   * handed in, never the command. An agent started again is sent the same line again, which goes to the log as well.
   */
  let replaying = true;
  let firstMessage = true;
  /** The start-up line, as the agent was first sent it. */
  let startUpText: string | undefined;
  function isStartUpLine(message: ChatMessage): message is Extract<ChatMessage, { type: 'user' }> {
    const first = firstMessage;
    firstMessage = false;
    if (message.type !== 'user' || readRelayMark(message.text) !== undefined) return false;
    if (replaying && first) {
      startUpText = message.text;
      return true;
    }
    const again = startLineDue && message.text === startUpText;
    startLineDue = false;
    return again;
  }

  stops.push(
    log.follow(agent.id, {
      message: (message, at) => {
        track(message);
        const firstStart = startUpText === undefined;
        if (isStartUpLine(message)) {
          addRaw(writtenLine(message.text));
          // The material is shown once: started again, the agent is sent the same block, and only the log shows it.
          const block = firstStart ? readFilingBlock(message.text) : undefined;
          if (block) showAt(filingBubble(block, at), at);
        } else if (message.type === 'working') {
          if (message.step !== undefined) countStep(message.step, at);
        } else {
          if (message.type === 'permission') holdAskedStep(message);
          const node = render(message, at);
          if (node) showAt(node, at);
          else if (TURN_ENDS.has(message.type)) showSteps();
          if (node && message.type === 'permission') offerFocus(node);
          if (node && (message.type === 'usage' || message.type === 'unreachable')) takeFocusFromBox(node);
        }
        draw();
      },
      raw: addRaw,
      changes: (changes, at) => {
        reported.push(...changes);
        changes.filter(isSavedAnswer).forEach((change) => showAt(savedAnswerNote(change), at));
      },
    }),
  );
  replaying = false;
  ready = true;
  followState('working');
  draw();

  stops.push(
    followChatCards(agent.id, {
      added: (card) => {
        show(card.el);
        drawBox();
      },
      removed: (card) => {
        card.el.remove();
        drawBox();
      },
    }),
  );

  /** A grilling agent's messages go through the session, in line with the answers recorded for it. */
  const throughSession = agent.kind === 'grilling';
  const session = createSessionClient(grillo);
  const joined = (...parts: string[]) => parts.filter((part) => part !== '').join(' ');

  /**
   * Sends one message through the session, after whatever it is still sending to the agent. The box holds only what
   * the member wrote: words heard in a meeting stay held until "Record this answer" (`heard-area.ts`).
   */
  async function sendThroughSession(value: string): Promise<ChatActionResult> {
    try {
      await session.sendBox(agent.id, value, '');
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: messageOf(error) };
    }
  }

  /** Any other agent's message goes through the session too: what it heard in a meeting goes in front of it (issue #491). */
  async function sendWithHeard(value: string): Promise<ChatActionResult> {
    try {
      const result = await session.sendWithHeard(agent.id, value);
      return result.ok ? result : { ok: false, reason: result.reason };
    } catch (error) {
      return { ok: false, reason: messageOf(error) };
    }
  }

  /** Sends what the box held; the box has already emptied, so the member can write the next message meanwhile. */
  async function sendBox(value: string): Promise<void> {
    if (value.trim() === '') {
      input.value = value;
      return;
    }
    const target = ownAnswer;
    sending = true;
    // What the member writes is theirs, never a start-up line.
    startLineDue = false;
    drawBox();
    // While a typed answer is on its way, the question's options send nothing.
    target?.sending();
    const result = target
      ? await act(() => grillo.invoke('agent-chat:answer', { id: target.id, option: value }))
      : throughSession
        ? await sendThroughSession(value)
        : // A line another folder has due for the agent goes in front (`message-leads.ts`).
          await sendLed(agent, value, sendWithHeard, (answer) => answer.ok);
    sending = false;
    drawBox();
    if (!result.ok) {
      input.value = joined(value, input.value);
      if (target) target.failed(result.reason);
      else show(errorNote(`Not sent: ${result.reason}`));
      return;
    }
    if (target) {
      target.done();
      const sentAt = new Date();
      showAt(bubble([MEMBER], personText(value), sentAt, true), sentAt);
    }
  }

  return {
    shown() {
      wordDayLines();
      msgs.scrollTop = msgs.scrollHeight;
      if (logShown()) logText.scrollTop = logText.scrollHeight;
      input.focus();
    },
    setInput(value) {
      input.value = value;
    },
    endNote: () => failure,
    // The view itself says that the agent stopped, under the conversation it keeps until the agent is closed.
    showsEnd: true,
    dispose() {
      clearTimeout(pauseTimer);
      heard.dispose();
      stops.forEach((stop) => stop());
      log.forget(agent.id);
    },
  };
}

/** The chat view as a body panel for every agent kind; a terminal agent's tab gets the terminal instead. */
export function chatViewPanel(options: ChatViewOptions = {}): TabPanel {
  const terminal = options.terminal ?? terminalPanel();
  const logFor = options.log ?? appChatLog;
  const answering = options.answering ?? ownTimeAgents;
  const meeting = options.meeting ?? meetingController;
  return {
    kinds: 'all',
    slot: 'body',
    priority: CHAT_VIEW_PRIORITY,
    mount(el, context) {
      if (context.agent.runtime !== 'chat') return terminal.mount(el, context);
      return mountChatView(el, context, logFor(context.grillo), answering, meeting);
    },
  };
}
