/**
 * The laptop as the project summary's tests see it: the settings file kept in memory and a list of running agents,
 * behind the same `GrilloApi` the window has. No window, no main process.
 */
import type { AgentInfo } from '../../shared/agents';
import type { GrilloApi } from '../../shared/ipc';
import type { SettingValue } from '../../shared/store';

export interface FakeGrillo {
  grillo: GrilloApi;
  /** The settings file's values by key: a test reads what was kept, or plants what an older version left. */
  settings: Map<string, unknown>;
  /** The running agents `agents:list` answers with; a test may replace it with anything. */
  agents: unknown;
}

export function createFakeGrillo(agents: AgentInfo[] = []): FakeGrillo {
  const fake: FakeGrillo = {
    settings: new Map(),
    agents,
    grillo: {
      async invoke(channel: string, payload: unknown): Promise<unknown> {
        const { key, defaultValue, value } = (payload ?? {}) as { key: string; defaultValue: SettingValue; value: SettingValue };
        if (channel === 'settings:get') return fake.settings.has(key) ? structuredClone(fake.settings.get(key)) : defaultValue;
        if (channel === 'agents:list') return fake.agents;
        if (channel !== 'settings:set') throw new Error(`The fake laptop does not answer '${channel}'.`);
        fake.settings.set(key, structuredClone(value));
        return undefined;
      },
      on: () => () => undefined,
    } as GrilloApi,
  };
  return fake;
}
