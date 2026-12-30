/**
 * The live session's IPC contract: one invoke channel per `SessionHost` method (`session:<method>`), and the
 * `session:changed` event main sends after every change. The renderer reaches the host through
 * `createSessionClient`, which turns a refusal back into a `SessionError`, as the store client does.
 */
import type { SessionHost } from '../main/features/session/session';
import type { AgentId } from './agents';
import type { GrilloApi } from './ipc';
import { type SeenOutcome, SessionError, type SessionErrorKind, type SessionState } from './session';

export const SESSION_METHODS = [
  'startSession',
  'setPresent',
  'tickConsent',
  'setRecording',
  'pause',
  'resume',
  'captureStopped',
  'setSource',
  'endSession',
  'setChannel',
  'channels',
  'tellSession',
  'sendBox',
  'sendWithHeard',
  'releaseHeld',
  'editBox',
  'recordAnswer',
  'saveTypedAnswer',
  'retryRecord',
  'correctLine',
  'heardForQuestion',
  'typePresent',
  'skip',
  'jump',
  'state',
  'ticketAtHand',
  'questionAtHand',
  'lastOutcome',
  'leftTickets',
] as const satisfies readonly (keyof SessionHost)[];

export type SessionMethod = (typeof SESSION_METHODS)[number];

// Fails to compile when a SessionHost method is missing from SESSION_METHODS.
const everyMethodListed: Record<Exclude<keyof SessionHost, SessionMethod>, never> = {};
void everyMethodListed;

export type SessionChannel<M extends SessionMethod = SessionMethod> = `session:${M}`;

export function sessionChannel<M extends SessionMethod>(method: M): SessionChannel<M> {
  return `session:${method}`;
}

/** What a session channel answers. A refusal travels as data, since Electron keeps only an error's message. */
export type SessionResult<T> = { ok: true; value: T } | { ok: false; error: { kind: SessionErrorKind; message: string } };

type SessionInvokeChannels = {
  [M in SessionMethod as SessionChannel<M>]: {
    request: Parameters<SessionHost[M]>;
    response: SessionResult<Awaited<ReturnType<SessionHost[M]>>>;
  };
};

declare module './ipc' {
  // The session's channels join the app's channel map; the interface adds nothing of its own.
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface InvokeChannels extends SessionInvokeChannels {}
  interface EventChannels {
    /** The session after a change: a call, a transcribed slice; null once it has ended. */
    'session:changed': SessionState | null;
    /**
     * The live transcript words a chat agent's open channel holds for its next recorded answer; '' once none are held,
     * with `sent` true when a recorded answer took the whole message box or a typed answer, skip or jump dropped it.
     */
    'session:held': { agentId: AgentId; text: string; sent: boolean };
    /**
     * Something a meeting agent says happened (an answer recorded or not, a question skipped, nothing left to ask),
     * sent once, the first time main reads it. The agent wrote it: a screen shows its text as plain text only.
     */
    'session:outcome': { agentId: AgentId; outcome: SeenOutcome };
    /**
     * Something the session's own work got wrong outside any call, for the member to act on: a ticket a meeting agent
     * held when it stopped could not be released.
     */
    'session:notice': string;
  }
}

/** The renderer's session host: every method answers through IPC, so `state` is asynchronous too. */
export type SessionClient = {
  [M in SessionMethod]: (...args: Parameters<SessionHost[M]>) => Promise<Awaited<ReturnType<SessionHost[M]>>>;
};

type AnyInvoke = (channel: string, payload: unknown) => Promise<SessionResult<unknown>>;

export function createSessionClient(api: GrilloApi): SessionClient {
  const invoke = api.invoke as unknown as AnyInvoke;
  const call =
    (method: SessionMethod) =>
    async (...args: unknown[]): Promise<unknown> => {
      const result = await invoke(sessionChannel(method), args);
      if (!result.ok) throw new SessionError(result.error.kind, result.error.message);
      return result.value;
    };
  return Object.fromEntries(SESSION_METHODS.map((method) => [method, call(method)])) as unknown as SessionClient;
}
