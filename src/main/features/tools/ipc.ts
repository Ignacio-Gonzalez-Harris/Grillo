import { app } from 'electron';
import type { GitHubIdentity, IdentityResult, LaptopDetails } from '../../../shared/tools';
import type { FeatureContext } from '../../app/features';
import type { MainIpc } from '../../ipc/bridge';
import { laptopDetails, systemName } from './details';
import { createToolChecker, type ToolChecker } from './detect';
import { createIdentityReader, IdentityError } from './identity';
import { createProcessRunner } from './process-runner';

export interface ToolsService extends ToolChecker {
  identity(): Promise<GitHubIdentity>;
  details(): Promise<LaptopDetails>;
}

async function identityResult(service: ToolsService): Promise<IdentityResult> {
  try {
    return { ok: true, identity: await service.identity() };
  } catch (error) {
    if (error instanceof IdentityError) return { ok: false, reason: error.reason };
    throw error;
  }
}

export function registerTools(ipc: MainIpc, service: ToolsService): void {
  ipc.handle('tools:check', (options) => service.checkTools(options ?? {}));
  ipc.handle('tools:identity', () => identityResult(service));
  ipc.handle('tools:details', () => service.details());
}

export function register({ ipc }: FeatureContext): void {
  const runner = createProcessRunner();
  // Each row is told to the windows as its own check finishes: a later start fills its three rows one by one.
  const { checkTools } = createToolChecker({ runner, onRowChecked: (row) => ipc.send('tools:row-checked', row) });
  const { identity } = createIdentityReader(runner);
  const laptop = {
    system: systemName({ platform: process.platform, version: process.getSystemVersion(), arch: process.arch }),
    grilloVersion: app.getVersion(),
  };
  registerTools(ipc, { checkTools, identity, details: async () => laptopDetails(await checkTools(), laptop) });
}
