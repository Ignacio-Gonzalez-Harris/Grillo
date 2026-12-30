import { describe, expect, it } from 'vitest';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { DEFAULT_PRD_STRUCTURE } from '../../../main/store/defaults';
import { createMemoryStore } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import { createGrilloApi } from '../../../preload/bridge';
import type { AgentInfo, AgentState, StartAgentRequest } from '../../../shared/agents';
import { PRD_WRITER_TITLE, startPrdWriter, startRegenerate } from './agents';
import { saveAndWrite } from './sections/save';

// Made-up project only.
const PROJECT = 'example-org/sample-project-1';
const FOLDER = '/memory/Grillo/example-org/sample-project-1';

/** The real store IPC over the in-memory store, and a stand-in agent runtime that lists `running` and records starts. */
async function setup(running: AgentInfo[]) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const store = createMemoryStore({ now: () => new Date('2026-10-22T10:00:00.000Z') });
  registerStoreIpc(ipc, store, createMemorySettings());
  const starts: StartAgentRequest[] = [];
  ipc.handle('agents:list', () => running);
  ipc.handle('agents:start', async (request) => {
    // An answer that takes a moment, as the real runtime's does: a second press can come meanwhile.
    await new Promise((resolve) => setTimeout(resolve, 0));
    starts.push(request);
    const id = `agent-${starts.length}`;
    running = [...running, { id, kind: request.kind, title: request.title, folder: request.folder, waiting: false, state: 'working' }];
    return id;
  });
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  const grillo = createGrilloApi(fake.renderer);
  return { store, grillo, starts };
}

const writerIn = (state: AgentState, folder = FOLDER): AgentInfo => ({
  id: 'writer-1',
  kind: 'grilling',
  title: PRD_WRITER_TITLE,
  folder,
  waiting: state !== 'working',
  state,
});

/** The three ways a PRD writer is started, each answering how the start ended and whether the sections were saved. */
const starters = {
  startPrdWriter: async ({ grillo }: Awaited<ReturnType<typeof setup>>) => startPrdWriter(grillo, FOLDER),
  startRegenerate: async ({ grillo }: Awaited<ReturnType<typeof setup>>) => startRegenerate(grillo, PROJECT, FOLDER),
  saveAndWrite: async ({ store, grillo }: Awaited<ReturnType<typeof setup>>) =>
    saveAndWrite({ store, grillo }, { project: PROJECT, structure: DEFAULT_PRD_STRUCTURE, renamed: [] }, () => undefined),
};

describe('starting a PRD writer: never a second one at work in the folder', () => {
  describe.each(Object.entries(starters))('%s', (_name, start) => {
    it.each<AgentState>(['working', 'needs-you'])('starts nothing and answers the writer at work when one is %s', async (state) => {
      const context = await setup([writerIn(state)]);

      await expect(start(context)).resolves.toEqual({ agentId: 'writer-1', started: false });

      expect(context.starts).toEqual([]);
    });

    it.each<AgentState>(['finished', 'stopped', 'failed'])('starts one when the only writer is %s', async (state) => {
      const context = await setup([writerIn(state)]);

      await expect(start(context)).resolves.toEqual({ agentId: 'agent-1', started: true });

      expect(context.starts).toEqual([expect.objectContaining({ folder: FOLDER, title: PRD_WRITER_TITLE })]);
    });

    it('starts one when the writer at work belongs to another project', async () => {
      const context = await setup([writerIn('working', '/memory/Grillo/example-org/another')]);

      await expect(start(context)).resolves.toEqual({ agentId: 'agent-1', started: true });
    });
  });

  it('starts one writer for two presses at once, and answers the second with it', async () => {
    const context = await setup([]);

    const [first, second] = await Promise.all([startPrdWriter(context.grillo, FOLDER), startRegenerate(context.grillo, PROJECT, FOLDER)]);

    expect([first, second]).toEqual([
      { agentId: 'agent-1', started: true },
      { agentId: 'agent-1', started: false },
    ]);
    expect(context.starts).toHaveLength(1);
  });

  it('saves no sections while a writer is at work', async () => {
    const context = await setup([writerIn('needs-you')]);
    const before = await context.store.getStructure(PROJECT);
    const changed = { sections: DEFAULT_PRD_STRUCTURE.sections.slice(1) };
    let toldSaved = false;

    await saveAndWrite({ store: context.store, grillo: context.grillo }, { project: PROJECT, structure: changed, renamed: [] }, () => {
      toldSaved = true;
    });

    expect(toldSaved).toBe(false);
    await expect(context.store.getStructure(PROJECT)).resolves.toEqual(before);
  });
});
