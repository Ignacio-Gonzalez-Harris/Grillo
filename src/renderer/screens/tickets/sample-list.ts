/**
 * For tests only: the ticket list of the prototype's everyday view (`screen-ticket-management`, state `mine`) as the
 * store would return it. 30 tickets in scope, 4 left out of scope and 1 merged. Made-up people and tickets only.
 */
import type { Member, ProjectMap, Ticket, TicketKind } from '../../../main/store/types';
import type { TicketsView } from './tickets-data';

export const SAMPLE_PROJECT = 'example-org/sample-project-1';

const HOUR_MS = 60 * 60 * 1000;
const HOURS_PER_DAY = 24;

/** `days` whole days before `now`, as the store keeps a moment. */
export const daysBefore = (now: Date, days: number): string => new Date(now.getTime() - days * HOURS_PER_DAY * HOUR_MS).toISOString();

export const sampleMember = (login: string, name: string | null, domains: string[] = []): Member => ({
  login,
  name,
  email: null,
  role: 'sample role',
  domains,
  invitedAt: null,
  invitedBy: null,
  joinedAt: null,
  status: 'joined',
});

export const ME = sampleMember('ada-example', 'Ada Example', ['product', 'pricing']);
export const BEN = sampleMember('ben-example', 'Ben Example', ['engineering', 'operations']);
export const CARLA = sampleMember('carla-example', 'Carla Example', ['legal', 'privacy']);

/** An open, free, sorted ticket that nobody answered; `answers` says for each question whether it is answered. */
export function sampleTicket(number: number, extra: Partial<Ticket> = {}, answers: boolean[] = [false, false]): Ticket {
  return {
    id: { project: SAMPLE_PROJECT, number },
    title: `Sample ticket ${number}`,
    question: `A made-up question for sample ticket ${number}?`,
    whyItMatters: 'A made-up reason.',
    assumptions: [],
    kind: 'grilling',
    domains: ['engineering'],
    noDomain: false,
    blockers: [],
    assignee: null,
    state: 'open',
    duplicateOf: null,
    questions: answers.map((answered, index) => ({ code: `Q${number}.${index + 1}`, text: `Made-up question ${index + 1}?`, answered })),
    claim: null,
    closedAt: null,
    closedBy: null,
    ...extra,
  };
}

/** A ticket `login` has since `days` ago, through `by`. */
const held = (now: Date, login: string, days: number, by = login): Partial<Ticket> => ({ assignee: login, claim: { since: daysBefore(now, days), by } });

const closed = (now: Date, days: number): Partial<Ticket> => ({ state: 'closed', closedAt: daysBefore(now, days), closedBy: ME.login });

const range = (from: number, count: number): number[] => Array.from({ length: count }, (_unused, index) => from + index);

function sampleTickets(now: Date): Ticket[] {
  const research: TicketKind = 'research';
  return [
    sampleTicket(1, { ...held(now, ME.login, 2), domains: ['product'] }, [true, false, false]),
    sampleTicket(2, { ...held(now, ME.login, 1), domains: ['pricing'] }),
    sampleTicket(3, { ...held(now, ME.login, 1, CARLA.login), domains: ['product'] }),
    sampleTicket(4, { domains: [], noDomain: true }),
    sampleTicket(5, { domains: ['product'] }, [false, false, false]),
    sampleTicket(6, { domains: ['pricing'] }, [false]),
    sampleTicket(7, { ...held(now, CARLA.login, 3), domains: ['legal', 'privacy'] }, [false, false, false, false]),
    sampleTicket(8, { ...held(now, CARLA.login, 1), domains: ['privacy'] }),
    ...range(9, 4).map((number) => sampleTicket(number, held(now, BEN.login, 2))),
    sampleTicket(13, { domains: ['operations'] }),
    sampleTicket(14, { kind: research }),
    sampleTicket(15, { domains: ['legal'] }),
    sampleTicket(16, { blockers: [7], domains: ['product'] }),
    sampleTicket(17, { blockers: [7], domains: ['legal', 'privacy'] }),
    sampleTicket(18, { blockers: [2], domains: ['pricing'] }),
    ...range(19, 12).map((number) => sampleTicket(number, closed(now, 1), [true])),
    ...range(31, 4).map((number) => sampleTicket(number, closed(now, 1))),
    sampleTicket(35, { ...closed(now, 1), duplicateOf: 1 }),
  ];
}

const sampleMap: ProjectMap = {
  number: 99,
  destination: 'A PRD for Sample project 1.',
  notes: '',
  settled: [],
  fog: [],
  outOfScope: range(31, 4).map((number) => `Sample ticket ${number}: a made-up reason (#${number})`),
};

export function sampleView(now: Date): TicketsView {
  return {
    project: {
      id: SAMPLE_PROJECT,
      name: 'Sample project 1',
      repository: { owner: 'example-org', name: 'sample-project-1' },
      structure: { sections: [] },
      members: [ME, BEN, CARLA],
      archived: false,
    },
    permission: 'admin',
    member: ME,
    map: sampleMap,
    tickets: sampleTickets(now),
    sources: [],
    waiting: [],
    lastSorting: null,
  };
}
