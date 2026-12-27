import { app, shell } from 'electron';
import type { FeatureContext } from '../../app/features';
import { createExportFeature } from './export';

/** Export on IPC: files are saved into the laptop's own Downloads folder, and shown there on request. */
export function register({ ipc }: FeatureContext): void {
  const feature = createExportFeature({
    folder: () => app.getPath('downloads'),
    showInFolder: (path) => shell.showItemInFolder(path),
  });
  ipc.handle('export:save', (request) => feature.save(request));
  ipc.handle('export:show', (request) => feature.show(request));
}
