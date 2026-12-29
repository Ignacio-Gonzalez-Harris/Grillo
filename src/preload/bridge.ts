import type { GrilloApi } from '../shared/ipc';

type Listener = (event: unknown, payload: unknown) => void;

/** The part of Electron's `ipcRenderer` the bridge needs. */
export interface RendererTransport {
  invoke(channel: string, payload: unknown): Promise<unknown>;
  on(channel: string, listener: Listener): unknown;
  removeListener(channel: string, listener: Listener): unknown;
}

/** What Electron puts in front of an error thrown in the main process; it means nothing to the member. */
const IPC_WRAPPING = /^Error invoking remote method '[^']*': (?:\w*Error: )?/;

/** A refusal from the main process with Electron's wrapping taken off; anything that is not an `Error` stays as it is. */
function plainRefusal(reason: unknown): unknown {
  if (!(reason instanceof Error)) {
    return reason;
  }
  const message = reason.message.replace(IPC_WRAPPING, '');
  return message === reason.message ? reason : new Error(message);
}

/** Builds `window.grillo`: the renderer's only way to reach the main process. */
export function createGrilloApi(transport: RendererTransport): GrilloApi {
  return {
    async invoke(channel, payload) {
      try {
        return (await transport.invoke(channel, payload)) as Awaited<ReturnType<GrilloApi['invoke']>>;
      } catch (reason) {
        throw plainRefusal(reason);
      }
    },
    on(channel, listener) {
      const forward: Listener = (_event, payload) => listener(payload as Parameters<typeof listener>[0]);
      transport.on(channel, forward);
      return () => {
        transport.removeListener(channel, forward);
      };
    },
  };
}
