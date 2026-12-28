import type { ChatQuestionItem } from '../../../shared/agent-chat';

/**
 * Reads Claude Code's stream-json output (one JSON event per line). The input is untrusted: every line that does not
 * have the expected shape becomes an `error` event, never a thrown exception. Event types it does not know are
 * `ignored`, because Claude Code adds new ones between versions.
 */
export type StreamEvent =
  | { kind: 'init'; sessionId: string; model: string; tools: string[] }
  | { kind: 'assistant'; text: string; toolUses: ToolUse[] }
  | { kind: 'result'; isError: boolean; text: string }
  | { kind: 'question'; requestId: string; input: Record<string, unknown>; questions: ChatQuestionItem[] }
  | {
      kind: 'permission';
      requestId: string;
      toolName: string;
      input: Record<string, unknown>;
      description: string;
    }
  /** A control request with a readable id that cannot be served: Claude Code must still get an answer. */
  | { kind: 'refused-request'; requestId: string; message: string }
  /** Claude Code's answer to a control request Grillo sent. */
  | { kind: 'control-response'; requestId: string; error: string | undefined }
  /** Claude Code withdrew a control request it sent. */
  | { kind: 'cancel'; requestId: string }
  /**
   * The agent is at work with no words for the member: a tool call (`toolUses`), a tool's result (`failedResults`
   * holds the ones that failed), thinking or a sub-agent.
   */
  | { kind: 'activity'; toolUses: ToolUse[]; failedResults: FailedToolResult[] }
  /** Claude Code's word on the person's usage (`rate_limit_event`): its status, and when it resets if it said. */
  | { kind: 'usage'; status: string; resetsAt: Date | undefined }
  | { kind: 'ignored' }
  | { kind: 'error'; message: string };

/** One tool call in an assistant message. Blocks without a readable id, name or input are left out. */
export interface ToolUse {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** A tool's result that came back as an error, with its text (for a command: its exit code and error lines). */
export interface FailedToolResult {
  toolUseId: string;
  text: string;
}

const ASK_USER_QUESTION = 'AskUserQuestion';

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function error(message: string): StreamEvent {
  return { kind: 'error', message };
}

/** Splits stdout chunks into whole lines, keeping a partial line until the rest arrives. */
export function createLineSplitter(): { push(chunk: string): string[]; flush(): string[] } {
  let pending = '';
  const clean = (lines: string[]): string[] =>
    lines.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line)).filter((line) => line.trim() !== '');
  return {
    push(chunk) {
      const parts = (pending + chunk).split('\n');
      pending = parts.pop() ?? '';
      return clean(parts);
    },
    flush() {
      const rest = pending;
      pending = '';
      return clean([rest]);
    },
  };
}

function parseInit(event: JsonObject): StreamEvent {
  const { session_id: sessionId, model, tools } = event;
  if (!isText(sessionId) || typeof model !== 'string' || !Array.isArray(tools) || !tools.every(isText)) {
    return error('Claude Code started a turn, but its session, model or tool list could not be read');
  }
  return { kind: 'init', sessionId, model, tools: [...tools] };
}

function parseAssistant(event: JsonObject): StreamEvent {
  const content = isObject(event.message) ? event.message.content : undefined;
  if (!Array.isArray(content) || !content.every(isObject)) {
    return error('An assistant message could not be read: its content is not a list of blocks');
  }
  const textBlocks = content.filter((block) => block.type === 'text');
  if (!textBlocks.every((block) => typeof block.text === 'string')) {
    return error('An assistant message could not be read: a text block has no text');
  }
  const toolUses = content.flatMap(readToolUse);
  // A sub-agent's messages carry the tool call that started it; only the agent's own words become bubbles.
  if (isText(event.parent_tool_use_id) || textBlocks.length === 0) {
    return { kind: 'activity', toolUses, failedResults: [] };
  }
  return { kind: 'assistant', text: textBlocks.map((block) => block.text as string).join('\n'), toolUses };
}

function readToolUse(block: JsonObject): ToolUse[] {
  const { type, id, name, input } = block;
  return type === 'tool_use' && isText(id) && isText(name) && isObject(input) ? [{ id, name, input }] : [];
}

/** A tool result's text: a plain string, or the text blocks of a list joined by line breaks. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part): part is JsonObject => isObject(part) && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text as string)
    .join('\n');
}

function readFailedResult(block: unknown): FailedToolResult[] {
  if (!isObject(block) || block.type !== 'tool_result' || block.is_error !== true || !isText(block.tool_use_id)) return [];
  return [{ toolUseId: block.tool_use_id, text: resultText(block.content) }];
}

/** How many milliseconds one of Claude Code's times (unix epoch seconds) is. */
const MS_PER_SECOND = 1000;

/**
 * Claude Code's word on the person's usage: `rate_limit_info` with a `status` and, when Claude Code gives one, the
 * time it resets (`resetsAt`, unix epoch seconds). A reset time that is not a usable number is left out, never guessed.
 */
function parseUsage(event: JsonObject): StreamEvent {
  const info = event.rate_limit_info;
  if (!isObject(info) || !isText(info.status)) {
    return error('Claude Code said something about your usage that Grillo cannot read');
  }
  const { resetsAt } = info;
  const usable = typeof resetsAt === 'number' && Number.isFinite(resetsAt) && resetsAt > 0;
  const time = usable ? new Date(resetsAt * MS_PER_SECOND) : undefined;
  return { kind: 'usage', status: info.status, resetsAt: time && !Number.isNaN(time.getTime()) ? time : undefined };
}

function parseResult(event: JsonObject): StreamEvent {
  const { subtype, is_error: isError, result } = event;
  if (typeof subtype !== 'string' || (result !== undefined && typeof result !== 'string')) {
    return error('The end of a turn could not be read');
  }
  return { kind: 'result', isError: isError === true || subtype !== 'success', text: result ?? '' };
}

function parseQuestions(input: JsonObject): ChatQuestionItem[] | undefined {
  const { questions } = input;
  if (!Array.isArray(questions) || questions.length === 0) {
    return undefined;
  }
  const items: ChatQuestionItem[] = [];
  for (const item of questions) {
    if (!isObject(item) || !isText(item.question) || !Array.isArray(item.options)) {
      return undefined;
    }
    const options = item.options.map((option: unknown) =>
      isObject(option) && isText(option.label)
        ? { label: option.label, description: typeof option.description === 'string' ? option.description : '' }
        : undefined,
    );
    if (options.length === 0 || options.some((option) => option === undefined)) {
      return undefined;
    }
    items.push({
      question: item.question,
      header: typeof item.header === 'string' ? item.header : '',
      options: options as ChatQuestionItem['options'],
      multiSelect: item.multiSelect === true,
    });
  }
  return items;
}

function parseControlRequest(event: JsonObject): StreamEvent {
  const { request_id: requestId, request } = event;
  if (!isText(requestId)) {
    return error('Claude Code asked something without an id, so it cannot be answered');
  }
  const refuse = (message: string): StreamEvent => ({ kind: 'refused-request', requestId, message });
  if (!isObject(request) || request.subtype !== 'can_use_tool') {
    return refuse('Grillo does not handle this kind of control request');
  }
  const { tool_name: toolName, input, description } = request;
  if (!isText(toolName) || !isObject(input)) {
    return refuse('A tool request had no tool name or input');
  }
  if (toolName === ASK_USER_QUESTION) {
    const questions = parseQuestions(input);
    return questions ? { kind: 'question', requestId, input, questions } : refuse('A question could not be read');
  }
  return {
    kind: 'permission',
    requestId,
    toolName,
    input,
    description: typeof description === 'string' ? description : '',
  };
}

/** A `user` event Claude Code prints is a tool's result coming back: work, never words for the member. */
function parseUser(event: JsonObject): StreamEvent {
  const content = isObject(event.message) ? event.message.content : undefined;
  const toolResult = Array.isArray(content) && content.some((block) => isObject(block) && block.type === 'tool_result');
  if (!toolResult) return { kind: 'ignored' };
  return { kind: 'activity', toolUses: [], failedResults: (content as unknown[]).flatMap(readFailedResult) };
}

function parseCancelRequest(event: JsonObject): StreamEvent {
  const { request_id: requestId } = event;
  return isText(requestId)
    ? { kind: 'cancel', requestId }
    : error('Claude Code withdrew a request without an id, so its buttons cannot be found');
}

function parseControlResponse(event: JsonObject): StreamEvent {
  const { response } = event;
  if (!isObject(response) || !isText(response.request_id)) {
    return error('Claude Code answered a control request that cannot be identified');
  }
  const failed = response.subtype !== 'success';
  return {
    kind: 'control-response',
    requestId: response.request_id,
    error: failed ? (typeof response.error === 'string' ? response.error : 'unknown error') : undefined,
  };
}

/** Reads one event line. */
export function parseEventLine(line: string): StreamEvent {
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    return error('A line from Claude Code is not valid JSON');
  }
  if (!isObject(event) || typeof event.type !== 'string') {
    return error('A line from Claude Code is not an event');
  }
  switch (event.type) {
    case 'system':
      return event.subtype === 'init' ? parseInit(event) : { kind: 'ignored' };
    case 'assistant':
      return parseAssistant(event);
    case 'result':
      return parseResult(event);
    case 'control_request':
      return parseControlRequest(event);
    case 'control_response':
      return parseControlResponse(event);
    case 'control_cancel_request':
      return parseCancelRequest(event);
    case 'user':
      return parseUser(event);
    case 'rate_limit_event':
      return parseUsage(event);
    default:
      return { kind: 'ignored' };
  }
}
