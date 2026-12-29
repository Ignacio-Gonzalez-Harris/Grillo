import { describe, expect, it } from 'vitest';
import { createGrilloApi, type RendererTransport } from './bridge';

declare module '../shared/ipc' {
  interface InvokeChannels {
    'bridge-test:refuse': { request: void; response: void };
  }
}

/** A transport whose every invoke rejects with `reason`, as Electron's `ipcRenderer.invoke` does. */
function refusingTransport(reason: unknown): RendererTransport {
  return {
    invoke: () => Promise.reject(reason),
    on: () => undefined,
    removeListener: () => undefined,
  };
}

/** What Electron's `ipcRenderer.invoke` rejects with when the main handler throws `error`. */
function electronRefusal(channel: string, error: Error): Error {
  return new Error(`Error invoking remote method '${channel}': ${String(error)}`);
}

describe('the bridge passes a refusal from the main process on in its own words', () => {
  it.each([
    ['a plain Error', electronRefusal('agents:start', new Error('Claude Code is not signed in')), 'Claude Code is not signed in'],
    ['a TypeError', electronRefusal('agents:start', new TypeError('claude is not on the PATH')), 'claude is not on the PATH'],
    [
      'a reason that itself names a colon and a quote',
      electronRefusal('store:write', new Error("Couldn't save: 'tickets' (HTTP 403)")),
      "Couldn't save: 'tickets' (HTTP 403)",
    ],
    ['a message with no wrapping', new Error('Claude Code is not signed in'), 'Claude Code is not signed in'],
  ])('strips Electron’s wrapping from %s', async (_case, rejection, expected) => {
    const grillo = createGrilloApi(refusingTransport(rejection));

    const refusal = grillo.invoke('bridge-test:refuse', undefined);

    await expect(refusal).rejects.toBeInstanceOf(Error);
    await expect(refusal).rejects.toHaveProperty('message', expected);
  });

  it('still rejects, with the same value, when the rejection is not an Error', async () => {
    const reason = { code: 'not-an-error' };
    const grillo = createGrilloApi(refusingTransport(reason));

    await expect(grillo.invoke('bridge-test:refuse', undefined)).rejects.toBe(reason);
  });
});
