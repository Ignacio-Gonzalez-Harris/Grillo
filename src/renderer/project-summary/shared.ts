/**
 * The one loader of each project that the whole window shares: the pills of the navigation row and Home both follow
 * it, so one read feeds both and they never show different numbers.
 */
import type { ProjectId } from '../../main/store/types';
import type { GrilloApi } from '../../shared/ipc';
import { createStoreClient } from '../../shared/store';
import { projectFolder } from '../screens/map/map-data';
import { createSummaryLoader, type SummaryLoader } from './loader';

const loaders = new WeakMap<GrilloApi, Map<ProjectId, SummaryLoader>>();

/** The project's loader in the window that `grillo` belongs to; it reads nothing until it is asked. */
export function summaryLoaderFor(grillo: GrilloApi, project: ProjectId): SummaryLoader {
  const ofWindow = loaders.get(grillo) ?? new Map<ProjectId, SummaryLoader>();
  loaders.set(grillo, ofWindow);
  const known = ofWindow.get(project);
  if (known) return known;
  const store = createStoreClient(grillo);
  const loader = createSummaryLoader({ store, grillo }, { project, folder: () => projectFolder(store, project) });
  ofWindow.set(project, loader);
  return loader;
}
