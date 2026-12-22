/**
 * Answer text typed in the form and not yet saved, kept on this laptop so nothing typed is lost when a save fails or
 * the page closes (the issue's decision): the settings file under `unsavedAnswers`, by project, ticket number and
 * question code. It is never shared with another laptop, and a question's text is cleared once it is saved.
 *
 * Every write reads the key afresh and changes only its own entry, one write after the other, so two questions kept
 * at the same moment never undo each other.
 */
import type { TicketId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import type { SettingValue } from '../../../shared/store';

export const UNSAVED_ANSWERS_KEY = 'unsavedAnswers';

type Texts = { [code: string]: string };
type ByTicket = { [ticket: string]: Texts };
type ByProject = { [project: string]: ByTicket };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Only the parts of the stored value that have the shape Grillo writes; anything else is left out. */
function readable(stored: unknown): ByProject {
  const projects: ByProject = {};
  if (!isObject(stored)) return projects;
  for (const [project, tickets] of Object.entries(stored)) {
    if (!isObject(tickets)) continue;
    for (const [ticket, texts] of Object.entries(tickets)) {
      if (!isObject(texts)) continue;
      for (const [code, text] of Object.entries(texts)) {
        if (typeof text !== 'string' || text === '') continue;
        ((projects[project] ??= {})[ticket] ??= {})[code] = text;
      }
    }
  }
  return projects;
}

async function readAll(grillo: GrilloApi): Promise<ByProject> {
  return readable(await grillo.invoke('settings:get', { key: UNSAVED_ANSWERS_KEY, defaultValue: null }));
}

/** The text kept for each question of this ticket. */
export async function readUnsavedAnswers(grillo: GrilloApi, id: TicketId): Promise<Map<string, string>> {
  const texts = (await readAll(grillo))[id.project]?.[String(id.number)] ?? {};
  return new Map(Object.entries(texts));
}

let writes: Promise<unknown> = Promise.resolve();

/** Keeps `text` for one question, or forgets it when `text` is null or empty. */
export function keepUnsavedAnswer(grillo: GrilloApi, id: TicketId, code: string, text: string | null): Promise<void> {
  const write = writes.then(async () => {
    const all = await readAll(grillo);
    const ticket = String(id.number);
    const texts = { ...(all[id.project]?.[ticket] ?? {}) };
    if (text === null || text === '') delete texts[code];
    else texts[code] = text;
    const tickets = { ...(all[id.project] ?? {}) };
    if (Object.keys(texts).length === 0) delete tickets[ticket];
    else tickets[ticket] = texts;
    if (Object.keys(tickets).length === 0) delete all[id.project];
    else all[id.project] = tickets;
    await grillo.invoke('settings:set', { key: UNSAVED_ANSWERS_KEY, value: all as SettingValue });
  });
  // A failed write does not stop the ones after it; the caller hears of its own failure.
  writes = write.catch(() => undefined);
  return write;
}
