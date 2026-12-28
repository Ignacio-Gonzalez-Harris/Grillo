/**
 * The chat view (prototype `screen-chat-view`; PRD section 4.6 item 1, 4.5 item 5): the body of every chat agent's
 * tab. A head with the agent's kind, its state in words and one sentence, and a "⋯" menu; a conversation of message
 * bubbles with who and when, day lines, one line for the steps between messages and a working bubble (issue #349),
 * answers as a numbered single-choice list, permission prompts with Allow and Deny; the message box of the terminal view, whose Send
 * reads Stop while a step runs; and, opened from the menu, the technical log under it: the agent's raw event stream,
 * read-only (a chat agent has no terminal). A terminal agent's tab (`GRILLO_AGENT_RUNTIME=terminal`) keeps the
 * built-in terminal body.
 *
 * Everything goes through the agent chat protocol's channels (`agent-chat:*`) with the tab's id, which the chat
 * agent shares. While the session holds live transcript words for an agent that hears the meeting, the box shows
 * them and the meeting's "Use it" sends them (the session holds them in main and sends them as one message).
 */
import './chat-view.css';
import {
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
import { interruptAgent } from '../../components/terminal/agent-terminal';
import { kindWords, STATE_WORDS } from '../../components/terminal/status-line';
import { BOX_PLACEHOLDER, createTypeBox } from '../../components/terminal/type-box';
import { badge, button, iconButton } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { openMenu, popoverHost } from '../../theme/overlays';
import { terminalPanel } from '../agent-tab/terminal-panel';
import type { MountedPanel, TabPanel, TabPanelContext } from '../agent-tab/tab-panels';
import { el } from '../own-time/view';
import { renderPrdMarkdown } from '../prd/render';
import { followChatCards, sendLabelOf } from './chat-cards';
import { appChatLog, MAX_RAW_LINES, type ChatLog } from './chat-log';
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
  SOMETHING_ELSE_HINT,
  stepsLine,
  timeOfDay,
  type FilingBlock,
} from './conversation';

/** Above the built-in terminal (priority 0), so every chat agent's tab shows the chat view. */
export const CHAT_VIEW_PRIORITY = 10;
export const USE_IT_SENDS_THE_BOX =
  "Use it sends what the message box shows, your edits included, as one message; the agent distils the answer and keeps the whole talk as the question's discussion.";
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
const OWN_ANSWER_PLACEHOLDER = 'Type your own answer, then Send…';
const MEMBER = 'You';
/** The working bubble's words while no step says what it does. */
const WORKING = 'Working…';
/** The keys that move between a question's options: focus only, never an answer. */
const OPTION_MOVES: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
/** The number keys that pick an option, one to nine. */
const OPTION_NUMBER = /^[1-9]$/;
const QUESTION_WITHDRAWN = 'The agent withdrew this question.';
const PERMISSION_WITHDRAWN = 'The agent withdrew this request.';
/** The separator of several picks for one question, as Claude Code's own question prompt joins them. */
const PICK_SEPARATOR = ', ';
const LINE_BREAKS = /\r?\n/g;
/** The messages after which the agent's turn runs on: Grillo wrote to it, or it said something. */
const TURN_RUNS: ReadonlySet<ChatMessage['type']> = new Set(['user', 'init', 'assistant', 'working']);
/** The messages that end the agent's turn. */
const TURN_ENDS: ReadonlySet<ChatMessage['type']> = new Set(['result', 'failed']);
/** The messages after which the agent no longer runs the step it said it was on. */
const STEP_ENDS: ReadonlySet<ChatMessage['type']> = new Set(['user', 'question', 'permission', 'interrupted', 'result']);

export interface ChatViewOptions {
  /** The chat log the view reads from; the app's own, started with the shell, by default. */
  log?(grillo: GrilloApi): ChatLog;
  /** The body of a terminal agent's tab; the built-in terminal by default. */
  terminal?: TabPanel;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

function errorNote(text: string): HTMLElement {
  return el('p', 'note err small', [text]);
}

/** What a permission prompt would run, in one line: the command, the file, or the input itself. */
function toolSummary(input: Record<string, unknown>): string {
  for (const key of ['command', 'file_path', 'url', 'path']) {
    if (typeof input[key] === 'string') return input[key];
  }
  return JSON.stringify(input);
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

function mountChatView(root: HTMLElement, { agent, grillo, shell }: TabPanelContext, log: ChatLog): MountedPanel {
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
  const hint = el('p', 'chat-hint small muted', [USE_IT_SENDS_THE_BOX]);
  hint.hidden = true;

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

  root.append(el('div', 'chat-view', [el('div', 'card chat', [head, msgs, typeBox.el, hint]), technicalLog]));

  const logShown = (): boolean => technicalLog.hidden !== true;

  function showLog(on: boolean): void {
    const focusWasInside = technicalLog.contains(document.activeElement);
    technicalLog.hidden = !on;
    if (on) {
      logText.scrollTop = logText.scrollHeight;
      logText.focus();
    } else if (focusWasInside) more.focus();
  }

  function openAgentMenu(): void {
    openMenu(more, {
      name: MORE_FOR_AGENT,
      align: 'right',
      items: [
        { label: logShown() ? HIDE_TECHNICAL_LOG : SHOW_TECHNICAL_LOG, onSelect: () => showLog(!logShown()) },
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
  let drawnHead = '';

  function headSentence(): string {
    if (state === 'working') return stepSentence ?? STATE_WORDS.working.sentence;
    if (state !== 'needs-you') return (STATE_WORDS[state] ?? STATE_WORDS.working).sentence;
    if (asks !== 'choice') return WAITS_FOR_MESSAGE;
    return [...openAsks.values()].at(-1) === 'permission' ? WAITS_FOR_PERMISSION : WAITS_FOR_ANSWER;
  }

  function drawHead(): void {
    const { words, tone } = STATE_WORDS[state] ?? STATE_WORDS.working;
    const sentence = headSentence();
    // Drawn only when it changes, so a screen reader hears each state once.
    const key = JSON.stringify([words, sentence]);
    if (key === drawnHead) return;
    drawnHead = key;
    statePill.replaceChildren(badge(words, tone));
    stateSentence.textContent = sentence;
  }

  /** Stop while a step runs and nothing waits for the member; otherwise Send, under the label a card asks for. */
  function drawBox(): void {
    const stepRuns = state === 'working' && turnRunning;
    if (!stepRuns) stopAsked = false;
    typeBox.setSendLabel(sendLabelOf(agent.id));
    typeBox.setWorking(stepRuns);
    // While the held words' Use it is the main action, Send is not.
    send.classList.toggle('primary', !stepRuns && hint.hidden === true);
    drawWorking(stepRuns);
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

  stops.push(
    shell.onAgentTabs((list) => {
      const now = list.find((each) => each?.id === agent.id);
      if (now === undefined) return;
      state = now.state ?? 'working';
      asks = now.asks;
      draw();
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
   * The keys that were down when "Something else" moved focus to the box: each one's repeats do nothing until that key
   * itself is let go (or pressed afresh, when its letting go was missed), however other keys come and go meanwhile; so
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
  /** How to take away the buttons of each question and permission shown, should Claude Code withdraw it. */
  const withdrawals = new Map<string, () => void>();
  /** Why Claude Code ended, when it ended badly: the tab says it once the chat has gone. */
  let failure: string | undefined;
  /** The member stopped the step: the turn's end that follows is that stop, not an error. */
  let stoppedByMember = false;
  /** A plain line in the chat: until the chat frame and its cards draw them, what the agent's state means. */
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
   * radio group named by the question (a group of check boxes when it takes several picks). A single question is
   * answered by one pick, and ends with "Something else", whose answer is the next message; a prompt with several
   * questions, or one that takes several picks, is sent with "Send answers" once each has a pick. An answer goes once:
   * while it is on its way and once it went, every option is off, and the chosen one stays checked.
   */
  function questionBubble(id: string, questions: ChatQuestionItem[], at: Date): HTMLElement {
    const oneClick = questions.length === 1 && !questions[0].multiSelect;
    /** What is picked for each question, by its place in the prompt: the button and the agent's own label. */
    const picks: Array<Array<{ option: HTMLButtonElement; label: string }>> = questions.map(() => []);
    const optionButtons: HTMLButtonElement[] = [];
    const problem = el('div', '');
    /** An answer is on its way or went: a second press, or a held key, sends nothing more. Only a refusal clears it. */
    let answering = false;
    questionCount += 1;

    const everyQuestionPicked = () => picks.every((picked) => picked.length > 0);
    const check = (chosen: readonly HTMLButtonElement[]) =>
      optionButtons.forEach((option) => option.setAttribute('aria-checked', String(chosen.includes(option))));
    const lock = (locked: boolean) => {
      optionButtons.forEach((option) => {
        option.disabled = locked;
      });
      sendAnswers.disabled = locked || !everyQuestionPicked();
    };
    const finish = (chosen: HTMLButtonElement[]) => {
      lock(true);
      forgetOwnAnswer(id);
      check(chosen);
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
        const joined = Object.fromEntries(
          questions.map(({ question }, part) => [question, picks[part].map(({ label }) => label).join(PICK_SEPARATOR)]),
        );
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
      sendAnswers.disabled = !everyQuestionPicked();
    }

    const blocks = questions.flatMap(({ question, options, multiSelect }, part) => {
      const choices = options.map(({ label, description }, place) =>
        optionButton(place + 1, label, description, multiSelect ? 'checkbox' : 'radio'),
      );
      choices.forEach((option, place) => {
        const { label } = options[place];
        option.addEventListener('click', () => (oneClick ? void answer(label, [option]) : pick(part, multiSelect, option, label, choices)));
      });
      if (oneClick) {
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
          // The key that picked it may still be down: its repeats must not type or send in the box.
          keysDown.forEach((key) => keysOfThePick.add(key));
          input.focus();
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
      return [named, group];
    });

    const answerRow = oneClick ? el('p', 'hint small', [ANSWER_HINT]) : el('div', 'row', [sendAnswers]);
    withdrawals.set(id, () => {
      blocks.filter((block) => block.classList.contains('options')).forEach((block) => block.remove());
      answerRow.remove();
      forgetOwnAnswer(id);
      problem.replaceChildren(el('p', 'small muted', [QUESTION_WITHDRAWN]));
    });
    return bubble([name], [...blocks, answerRow, problem], at);
  }

  function permissionBubble(id: string, toolName: string, input: Record<string, unknown>, description: string, at: Date) {
    const outcome = el('div', '');
    const decide = async (channel: 'agent-chat:allow' | 'agent-chat:deny', done: string) => {
      allow.disabled = true;
      deny.disabled = true;
      const result = await act(() => grillo.invoke(channel, { id }));
      if (result.ok) {
        settleAskedStep(id, channel === 'agent-chat:allow');
        outcome.replaceChildren(el('p', 'small muted', [done]));
        return;
      }
      allow.disabled = false;
      deny.disabled = false;
      outcome.replaceChildren(errorNote(`Not sent: ${result.reason}`));
    };
    const allow = button('Allow', { small: true, variant: 'primary', onClick: () => void decide('agent-chat:allow', 'Allowed.') });
    const deny = button('Deny', { small: true, onClick: () => void decide('agent-chat:deny', 'Denied.') });
    const choices = el('div', 'row', [allow, deny]);
    withdrawals.set(id, () => {
      settleAskedStep(id, false);
      choices.remove();
      outcome.replaceChildren(el('p', 'small muted', [PERMISSION_WITHDRAWN]));
    });
    return bubble(
      [name, badge('Asks permission', 'warn')],
      [
        el('p', 'chat-text', [`${toolName}: `, el('code', '', [toolSummary(input)])]),
        ...(description !== '' ? [el('p', 'small muted', [description])] : []),
        choices,
        outcome,
      ],
      at,
    );
  }

  function render(message: ChatMessage, at: Date): HTMLElement | undefined {
    switch (message.type) {
      case 'assistant':
        return bubble([name], [agentText(message.text)], at);
      case 'user': {
        const relayed = readRelayMark(message.text);
        return relayed
          ? bubble([badge(`from Support, for ${relayed.member}`, 'info')], personText(relayed.text), at, true)
          : bubble([MEMBER], personText(message.text), at, true);
      }
      case 'question':
        return questionBubble(message.id, message.questions, at);
      case 'permission':
        return permissionBubble(message.id, message.toolName, message.input, message.description, at);
      case 'result': {
        const stopped = stoppedByMember;
        stoppedByMember = false;
        if (stopped) return plainNote(STOPPED_STEP);
        return message.isError ? errorNote(`The agent's turn ended with an error: ${message.text}`) : undefined;
      }
      case 'interrupted':
        stoppedByMember = true;
        return undefined;
      case 'usage':
      case 'unreachable':
        return plainNote(message.text);
      case 'error':
        return errorNote(message.message);
      case 'failed':
        failure = message.message;
        return el('p', 'note err small chat-text', [message.message]);
      case 'cancelled':
        withdrawals.get(message.id)?.();
        withdrawals.delete(message.id);
        return undefined;
      case 'answered':
        withdrawals.delete(message.id);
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
   * handed in, never the command.
   */
  let replaying = true;
  let firstMessage = true;
  function isStartUpLine(message: ChatMessage): message is Extract<ChatMessage, { type: 'user' }> {
    const first = firstMessage;
    firstMessage = false;
    return replaying && first && message.type === 'user' && readRelayMark(message.text) === undefined;
  }

  stops.push(
    log.follow(agent.id, {
      message: (message, at) => {
        track(message);
        if (isStartUpLine(message)) {
          addRaw(writtenLine(message.text));
          const block = readFilingBlock(message.text);
          if (block) showAt(filingBubble(block, at), at);
        } else if (message.type === 'working') {
          if (message.step !== undefined) countStep(message.step, at);
        } else {
          if (message.type === 'permission') holdAskedStep(message);
          const node = render(message, at);
          if (node) showAt(node, at);
          else if (TURN_ENDS.has(message.type)) showSteps();
        }
        draw();
      },
      raw: addRaw,
      changes: (changes, at) => changes.filter(isSavedAnswer).forEach((change) => showAt(savedAnswerNote(change), at)),
    }),
  );
  replaying = false;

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

  /**
   * The live transcript words the session holds for this agent, as last put into the box. The box stays the
   * member's: new words are added to the end of whatever it holds, and Send sends all of it as one message.
   */
  let shownHeld = '';
  const shownText = (words: string) => words.replace(LINE_BREAKS, ' ').trim();
  const joined = (...parts: string[]) => parts.filter((part) => part !== '').join(' ');

  /** Only a grilling agent's tab has the meeting's Use it, so only there does the box say what Use it sends. */
  const hasUseIt = agent.kind === 'grilling';

  function setShownHeld(words: string): void {
    shownHeld = words;
    hint.hidden = words === '' || !hasUseIt;
    drawBox();
  }

  function hold(words: string): void {
    if (words.startsWith(shownHeld)) {
      input.value = joined(input.value, shownText(words.slice(shownHeld.length)));
    } else {
      // The held words went out another way (the meeting's Use it): they leave the box, the member's text stays.
      input.value = joined(input.value.replace(shownText(shownHeld), '').trim(), shownText(words));
    }
    setShownHeld(words);
  }

  /** A protocol message (Use it, skip, …) took what the box showed: on a grilling tab that is the whole box. */
  function boxSent(): void {
    if (!hasUseIt) {
      hold('');
      return;
    }
    input.value = '';
    setShownHeld('');
    // An edit reported while the message was on its way described a box that has gone: the box is empty now.
    reportEdit();
  }

  stops.push(
    grillo.on('session:held', (payload: unknown) => {
      const { agentId, text: words, sent } = (payload ?? {}) as { agentId?: unknown; text?: unknown; sent?: unknown };
      if (agentId !== agent.id || typeof words !== 'string') return;
      if (sent === true) boxSent();
      else hold(words);
    }),
  );

  const session = createSessionClient(grillo);

  /** On a grilling tab the session keeps the box as the member edits it, so Use it sends what the box shows. */
  function reportEdit(): void {
    if (!hasUseIt) return;
    session.editBox(agent.id, input.value, shownHeld).catch((error: unknown) => {
      console.warn(`Grillo could not keep agent ${agent.id}'s message box for Use it.`, error);
    });
  }
  input.addEventListener('input', reportEdit);

  /** Sends the box through the session when it holds transcript words, so they are never held and sent again. */
  async function sendWithHeld(value: string, shown: string): Promise<ChatActionResult> {
    try {
      await session.sendBox(agent.id, value, shown);
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: messageOf(error) };
    }
  }

  async function releaseHeld(shown: string): Promise<void> {
    try {
      await session.releaseHeld(agent.id, shown);
    } catch (error) {
      console.warn(`Grillo could not release the transcript words held for agent ${agent.id}.`, error);
    }
  }

  /** Sends what the box held; the box has already emptied, so words spoken meanwhile land in an empty box. */
  async function sendBox(value: string): Promise<void> {
    if (value.trim() === '') {
      input.value = value;
      return;
    }
    const target = ownAnswer;
    const shown = shownHeld;
    setShownHeld('');
    send.disabled = true;
    // While a typed answer is on its way, the question's options send nothing.
    target?.sending();
    // An answer made from held words takes them: the meeting's Use it must not send them again.
    // The session must forget the box (held words, the member's edit) that went out here, or Use it sends it again.
    const sessionKnowsTheBox = hasUseIt || shown !== '';
    if (target && sessionKnowsTheBox) await releaseHeld(shown);
    const result = target
      ? await act(() => grillo.invoke('agent-chat:answer', { id: target.id, option: value }))
      : sessionKnowsTheBox
        ? await sendWithHeld(value, shown)
        : await act(() => grillo.invoke('agent-chat:send', { id: agent.id, text: value }));
    send.disabled = false;
    if (!result.ok) {
      input.value = joined(value, input.value);
      // The session forgot the box when it went out; it shows text again, which Use it must send.
      reportEdit();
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
      reportEdit();
    },
    endNote: () => failure,
    dispose() {
      stops.forEach((stop) => stop());
      log.forget(agent.id);
    },
  };
}

/** The chat view as a body panel for every agent kind; a terminal agent's tab gets the terminal instead. */
export function chatViewPanel(options: ChatViewOptions = {}): TabPanel {
  const terminal = options.terminal ?? terminalPanel();
  const logFor = options.log ?? appChatLog;
  return {
    kinds: 'all',
    slot: 'body',
    priority: CHAT_VIEW_PRIORITY,
    mount(el, context) {
      if (context.agent.runtime !== 'chat') return terminal.mount(el, context);
      return mountChatView(el, context, logFor(context.grillo));
    },
  };
}
