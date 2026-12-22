/**
 * Where the member left off (the UX redesign decision record, sections 3 and 10): the last open project and navigation
 * page, kept under one key of Grillo's settings file on this laptop, `lastPlace`, as
 * `{ "project": "<owner>/<repo>", "page": "<navigation page>" }`, or null when nothing is remembered. An agent's page is
 * not a place to return to: only the pages of the navigation row are remembered. The stored value is untrusted: anything
 * but that shape reads as nothing remembered.
 */
import type { GrilloApi } from '../../shared/ipc';
import { createStoreClient } from '../../shared/store';
import { isProjectPage, PROJECT_ID, PROJECT_PAGES, PROJECT_SCREEN } from './navigation';
import type { ProjectNavItem, ScreenParams } from './screens';

export const LAST_PLACE_KEY = 'lastPlace';

/** A type, not an interface, so it is a setting value as it stands. */
export type Place = {
  project: string;
  page: ProjectNavItem;
};

/** A screen to open, and what it is opened with. */
export interface Destination {
  screenId: string;
  params: ScreenParams;
}

const NOTHING_REMEMBERED = null;

/** The place a stored value names; null for anything else. */
export function readPlace(value: unknown): Place | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { project, page } = value as Record<string, unknown>;
  if (typeof project !== 'string' || !PROJECT_ID.test(project) || typeof page !== 'string' || !isProjectPage(page as ProjectNavItem)) return null;
  return { project, page: page as ProjectNavItem };
}

export interface PlaceMemory {
  /** The remembered place; null when there is none, it cannot be read or it is malformed. Never fails. */
  read(): Promise<Place | null>;
  /** Stores the place, or forgets it with null, when that differs from what is known to be stored. Never fails. */
  remember(place: Place | null): void;
}

export function createPlaceMemory(grillo: GrilloApi): PlaceMemory {
  /** What the settings file holds as far as this window knows (as JSON); undefined until a read or a write says. */
  let stored: string | undefined;
  /** Each change waits for the one before, so a late answer never overtakes a newer place. */
  let changes: Promise<void> = Promise.resolve();

  /** True when nothing at all is stored, so forgetting writes nothing; a value that cannot be read counts as something. */
  async function nothingStored(): Promise<boolean> {
    try {
      return (await grillo.invoke('settings:get', { key: LAST_PLACE_KEY, defaultValue: NOTHING_REMEMBERED })) === NOTHING_REMEMBERED;
    } catch {
      return false;
    }
  }

  async function store(place: Place | null): Promise<void> {
    const wanted = JSON.stringify(place);
    if (wanted === stored) return;
    if (stored === undefined && place === NOTHING_REMEMBERED && (await nothingStored())) {
      stored = wanted;
      return;
    }
    stored = wanted;
    try {
      await grillo.invoke('settings:set', { key: LAST_PLACE_KEY, value: place });
    } catch (error) {
      console.warn('Grillo could not store where you are; the next start may open elsewhere.', error);
    }
  }

  return {
    async read() {
      try {
        const place = readPlace(await grillo.invoke('settings:get', { key: LAST_PLACE_KEY, defaultValue: NOTHING_REMEMBERED }));
        stored = JSON.stringify(place);
        return place;
      } catch (error) {
        console.warn('Grillo could not read where you left off; it opens the project list.', error);
        return null;
      }
    },
    remember(place) {
      changes = changes.then(() => store(place));
    },
  };
}

/** True when the store opens this project now: it answers for exactly this project. Never fails. */
async function canOpen(grillo: GrilloApi, project: string): Promise<boolean> {
  try {
    const answer: unknown = await createStoreClient(grillo).getProject(project);
    return typeof answer === 'object' && answer !== null && (answer as { id?: unknown }).id === project;
  } catch (error) {
    console.warn('Grillo could not open the project you left off in; it opens the project list.', error);
    return false;
  }
}

/**
 * Where a start with every check passed opens: the remembered project on its remembered page, or on the project's
 * first page that exists when that page does not; the project list when nothing is remembered or the project can no
 * longer be opened.
 */
export async function placeToOpen(grillo: GrilloApi, memory: PlaceMemory, hasScreen: (screenId: string) => boolean): Promise<Destination> {
  const projectList: Destination = { screenId: PROJECT_SCREEN, params: {} };
  const place = await memory.read();
  if (place === null || !(await canOpen(grillo, place.project))) return projectList;
  const page = hasScreen(place.page) ? place.page : [...PROJECT_PAGES.keys()].find(hasScreen);
  return page === undefined ? projectList : { screenId: page, params: { project: place.project } };
}
