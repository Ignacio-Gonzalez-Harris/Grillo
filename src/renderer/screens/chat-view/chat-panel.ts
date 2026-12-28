/**
 * The chat view (prototype `screen-chat-view`; PRD section 4.6 item 1, 4.5 item 5): the body of every chat agent's
 * tab. A head with the agent's kind, its state in words and one sentence, and a "⋯" menu; message bubbles,
 * clickable answer buttons, permission prompts with Allow and Deny; the message box of the terminal view, whose Send
 * reads Stop while a step runs; and, opened from the menu, the technical log under it: the agent's raw event stream,
 * read-only (a chat agent has no terminal). A terminal agent's tab (`GRILLO_AGENT_RUNTIME=terminal`) keeps the
 * built-in terminal body.
 *
 * Everything goes through the agent chat protocol's channels (`agent-chat:*`) with the tab's id, which the chat
 * agent shares. While the session holds live transcript words for an agent that hears the meeting, the box shows
 * them and the meeting's "Use it" sends them (the session holds them in main and sends them as one message).
 */
import './chat-view.css';
import { readRelayMark, type ChatActionResult, type ChatAnswer, type ChatMessage, type ChatQuestionItem } from '../../../shared/agent-chat';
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
import { followChatCards, sendLabelOf } from './chat-cards';
import { appChatLog, MAX_RAW_LINES, type ChatLog } from './chat-log';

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
const SOMETHING_ELSE = 'Something else';
const SOMETHING_ELSE_HINT = 'Type your own answer in the message box.';
const MEMBER = 'You';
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

  function show(node: HTMLElement): void {
    msgs.append(node);
    msgs.scrollTop = msgs.scrollHeight;
  }

  function bubble(who: Array<Node | string>, body: Array<Node | string>, mine = false): HTMLElement {
    return el('div', mine ? 'bubble me' : 'bubble', [el('p', 'who', who), ...body]);
  }

  const text = (value: string) => el('p', 'chat-text', [value]);

  // A question answered with "Something else": the next Send is its answer.
  let ownAnswer: { id: string; done(): void; failed(reason: string): void } | undefined;
  /** How to take away the buttons of each question and permission shown, should Claude Code withdraw it. */
  const withdrawals = new Map<string, () => void>();
  /** Why Claude Code ended, when it ended badly: the tab says it once the chat has gone. */
  let failure: string | undefined;
  /** The member stopped the step: the turn's end that follows is that stop, not an error. */
  let stoppedByMember = false;
  /** A plain line in the chat: until the chat frame and its cards draw them, what the agent's state means. */
  const plainNote = (words: string) => el('p', 'note small chat-text', [words]);

  function forgetOwnAnswer(id: string): void {
    if (ownAnswer?.id !== id) return;
    ownAnswer = undefined;
    input.placeholder = BOX_PLACEHOLDER;
  }

  function questionBubble(id: string, questions: ChatQuestionItem[]): HTMLElement {
    const oneClick = questions.length === 1 && !questions[0].multiSelect;
    const picks = new Map<string, string[]>(questions.map(({ question }) => [question, []]));
    const optionButtons: HTMLButtonElement[] = [];
    const problem = el('div', '');

    const finish = (chosen: HTMLButtonElement[]) => {
      optionButtons.forEach((option) => {
        option.disabled = true;
      });
      chosen.forEach((option) => option.setAttribute('aria-pressed', 'true'));
      sendAnswers.disabled = true;
      forgetOwnAnswer(id);
    };
    const fail = (reason: string) => problem.replaceChildren(errorNote(`The answer was not sent: ${reason}`));

    const everyQuestionPicked = () => [...picks.values()].every((labels) => labels.length > 0);

    async function answer(option: ChatAnswer, chosen: HTMLButtonElement[]): Promise<void> {
      optionButtons.forEach((each) => {
        each.disabled = true;
      });
      sendAnswers.disabled = true;
      const result = await act(() => grillo.invoke('agent-chat:answer', { id, option }));
      if (result.ok) {
        finish(chosen);
        return;
      }
      optionButtons.forEach((each) => {
        each.disabled = false;
      });
      sendAnswers.disabled = !everyQuestionPicked();
      fail(result.reason);
    }

    const sendAnswers = button('Send answers', {
      small: true,
      variant: 'primary',
      disabled: true,
      onClick: () => {
        const joined = Object.fromEntries([...picks].map(([question, labels]) => [question, labels.join(PICK_SEPARATOR)]));
        const option: ChatAnswer = questions.length === 1 ? joined[questions[0].question] : joined;
        void answer(option, optionButtons.filter((each) => each.getAttribute('aria-pressed') === 'true'));
      },
    });

    function optionButton(label: string, description: string, onClick: (self: HTMLButtonElement) => void) {
      const option = el('button', 'opt', [el('span', 'strong', [label]), el('span', 'small', [description])]);
      option.type = 'button';
      option.setAttribute('aria-pressed', 'false');
      option.addEventListener('click', () => onClick(option));
      optionButtons.push(option);
      return option;
    }

    const blocks = questions.flatMap(({ question, options, multiSelect }) => {
      const choices = options.map(({ label, description }) =>
        optionButton(label, description, (self) => {
          if (oneClick) {
            void answer(label, [self]);
            return;
          }
          const picked = picks.get(question) ?? [];
          const siblings = optionButtons.filter((each) => each.dataset['question'] === question);
          const next = picked.includes(label)
            ? picked.filter((each) => each !== label)
            : multiSelect
              ? [...picked, label]
              : [label];
          picks.set(question, next);
          siblings.forEach((each) => each.setAttribute('aria-pressed', String(next.includes(each.dataset['label'] ?? ''))));
          sendAnswers.disabled = !everyQuestionPicked();
        }),
      );
      choices.forEach((choice, at) => {
        choice.dataset['question'] = question;
        choice.dataset['label'] = options[at].label;
      });
      if (oneClick) {
        choices.push(
          optionButton(SOMETHING_ELSE, SOMETHING_ELSE_HINT, (self) => {
            ownAnswer = { id, done: () => finish([self]), failed: fail };
            input.placeholder = OWN_ANSWER_PLACEHOLDER;
            input.focus();
          }),
        );
      }
      return [text(question), el('div', 'options', choices)];
    });

    const sendRow = oneClick ? [] : [el('div', 'row', [sendAnswers])];
    withdrawals.set(id, () => {
      blocks.filter((block) => block.classList.contains('options')).forEach((block) => block.remove());
      sendRow.forEach((row) => row.remove());
      forgetOwnAnswer(id);
      problem.replaceChildren(el('p', 'small muted', [QUESTION_WITHDRAWN]));
    });
    return bubble([name], [...blocks, ...sendRow, problem]);
  }

  function permissionBubble(id: string, toolName: string, input: Record<string, unknown>, description: string) {
    const outcome = el('div', '');
    const decide = async (channel: 'agent-chat:allow' | 'agent-chat:deny', done: string) => {
      allow.disabled = true;
      deny.disabled = true;
      const result = await act(() => grillo.invoke(channel, { id }));
      if (result.ok) {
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
    );
  }

  function render(message: ChatMessage): HTMLElement | undefined {
    switch (message.type) {
      case 'assistant':
        return bubble([name], [text(message.text)]);
      case 'user': {
        const relayed = readRelayMark(message.text);
        return relayed
          ? bubble([badge(`from Support, for ${relayed.member}`, 'info')], [text(relayed.text)], true)
          : bubble([MEMBER], [text(message.text)], true);
      }
      case 'question':
        return questionBubble(message.id, message.questions);
      case 'permission':
        return permissionBubble(message.id, message.toolName, message.input, message.description);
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
   * into the conversation.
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
      message: (message) => {
        track(message);
        if (isStartUpLine(message)) addRaw(writtenLine(message.text));
        else {
          const node = render(message);
          if (node) show(node);
        }
        draw();
      },
      raw: addRaw,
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
      show(bubble([MEMBER], [text(value)], true));
    }
  }

  return {
    shown() {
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
