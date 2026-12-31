/**
 * A merge that failed halfway, kept on this laptop until it finishes (issue #481's decision): the settings file under
 * `unfinishedMerges`, by project and merged ticket number, with the chosen ticket's number and what the merge knew so
 * far (the chosen ticket's question codes at its first read, the codes it copied). A later merge of the same ticket into
 * the same chosen ticket, on a later visit too, picks it up, so it copies nothing twice and its undo takes back every
 * copy; every read of the Tickets list shows each kept merge of an open ticket as unfinished, so it is finished before
 * that ticket is merged anywhere else (issue #547). A finished merge keeps nothing here: "Undo the merge" ends with the visit (PRD section 4.2 item 7, Merge).
 *
 * Every write reads the key afresh and changes only its own entry, one write after the other, so two merges kept at the
 * same moment never undo each other.
 */
import type { QuestionCode, TicketId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import type { SettingValue } from '../../../shared/store';
import type { Merge } from './merge';

export const UNFINISHED_MERGES_KEY = 'unfinishedMerges';

// Type aliases, not interfaces: only an alias is taken as a settings value as it stands.
type Kept = { into: number; before: QuestionCode[] | null; copied: QuestionCode[] };
type ByTicket = { [ticket: string]: Kept };
type ByProject = { [project: string]: ByTicket };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const isCodes = (value: unknown): value is QuestionCode[] => Array.isArray(value) && value.every((code) => typeof code === 'string');

function isKept(value: unknown): value is Kept {
  if (!isObject(value)) return false;
  const { into, before, copied } = value;
  return typeof into === 'number' && Number.isSafeInteger(into) && into > 0 && (before === null || isCodes(before)) && isCodes(copied);
}

/** A record with no prototype, so a key read from the file such as `__proto__` stays a plain key. */
const record = <T>(): T => Object.create(null) as T;

/** Only the entries that have the shape Grillo writes; anything else is left out. */
function readable(stored: unknown): ByProject {
  const projects = record<ByProject>();
  if (!isObject(stored)) return projects;
  for (const [project, tickets] of Object.entries(stored)) {
    if (!isObject(tickets)) continue;
    for (const [ticket, kept] of Object.entries(tickets)) {
      if (isKept(kept)) (projects[project] ??= record<ByTicket>())[ticket] = kept;
    }
  }
  return projects;
}

async function readAll(grillo: GrilloApi): Promise<ByProject> {
  return readable(await grillo.invoke('settings:get', { key: UNFINISHED_MERGES_KEY, defaultValue: null }));
}

/** The unfinished merge of `ticket` into `into` kept on this laptop; null when none is kept, or one into another ticket. */
export async function readUnfinishedMerge(grillo: GrilloApi, ticket: TicketId, into: TicketId): Promise<Merge | null> {
  const kept = (await readAll(grillo))[ticket.project]?.[String(ticket.number)];
  if (kept === undefined || kept.into !== into.number) return null;
  return { ...toMerge(ticket, kept), into };
}

/** A ticket key as Grillo writes it: an issue number, with no sign, fraction or leading zero. */
const TICKET_KEY = /^[1-9][0-9]*$/;

/**
 * Every unfinished merge kept on this laptop for one project, so a later visit shows each as unfinished (issue #547):
 * a key that is no issue number is left out, like any entry of another shape.
 */
export async function readUnfinishedMerges(grillo: GrilloApi, project: string): Promise<Merge[]> {
  const tickets = (await readAll(grillo))[project] ?? record<ByTicket>();
  return Object.entries(tickets)
    .filter(([ticket]) => TICKET_KEY.test(ticket) && Number.isSafeInteger(Number(ticket)))
    .map(([ticket, kept]) => toMerge({ project, number: Number(ticket) }, kept));
}

function toMerge(ticket: TicketId, kept: Kept): Merge {
  return { ticket, into: { project: ticket.project, number: kept.into }, before: kept.before === null ? null : new Set(kept.before), copied: new Set(kept.copied) };
}

let writes: Promise<unknown> = Promise.resolve();

/** Sets the ticket's entry, or takes it away when `kept` is null; nothing is written when there is nothing to take away. */
function change(grillo: GrilloApi, ticket: TicketId, kept: Kept | null): Promise<void> {
  const write = writes.then(async () => {
    const all = await readAll(grillo);
    const key = String(ticket.number);
    const tickets: ByTicket = Object.assign(record<ByTicket>(), all[ticket.project]);
    if (kept === null && tickets[key] === undefined) return;
    if (kept === null) delete tickets[key];
    else tickets[key] = kept;
    if (Object.keys(tickets).length === 0) delete all[ticket.project];
    else all[ticket.project] = tickets;
    await grillo.invoke('settings:set', { key: UNFINISHED_MERGES_KEY, value: all as SettingValue });
  });
  // A failed write does not stop the ones after it; the caller hears of its own failure.
  writes = write.catch(() => undefined);
  return write;
}

/** Keeps what the merge knows so far, so a later visit can finish it. */
export function keepUnfinishedMerge(grillo: GrilloApi, merge: Merge): Promise<void> {
  return change(grillo, merge.ticket, { into: merge.into.number, before: merge.before === null ? null : [...merge.before], copied: [...merge.copied] });
}

/** Forgets the ticket's unfinished merge: it finished, or can no longer be done. */
export function forgetUnfinishedMerge(grillo: GrilloApi, ticket: TicketId): Promise<void> {
  return change(grillo, ticket, null);
}
