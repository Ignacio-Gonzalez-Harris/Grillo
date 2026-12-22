/**
 * Which open tickets fit the people here: the rule the meeting agent picks its tickets by (`resources/skills/
 * grillo-meeting/SKILL.md`, Picking the next ticket), so the count the host sees before a meeting is the one the agent
 * works through. A ticket fits when it is open, waits for no other open ticket, and has a subject of someone present,
 * is open to anyone, or has no subject yet. A ticket that waits for another is counted apart: the agent never picks it
 * by itself, though the host can still switch to it by hand.
 */
import type { Member, Ticket } from '../../../../main/store/types';

export interface TicketsForPeople {
  /** The tickets that fit, lowest issue number first: the order the agent takes them in. */
  fit: Ticket[];
  /** Open tickets free to take whose subjects nobody here has, and those subjects in the order first met. */
  absent: { count: number; subjects: string[] };
  /** Open tickets that wait for another open ticket. */
  waiting: number;
}

const sameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Whether the ticket waits for another ticket that is still open. */
function waitsForAnother(ticket: Ticket, open: readonly Ticket[]): boolean {
  return open.some(({ id }) => id.number !== ticket.id.number && ticket.blockers.includes(id.number));
}

/** `tickets` may hold closed ones: only open tickets count, and only an open blocker makes a ticket wait. */
export function ticketsForPeople(tickets: readonly Ticket[], members: readonly Member[], present: readonly string[]): TicketsForPeople {
  const open = tickets.filter((ticket) => ticket.state === 'open');
  const here = members.filter((member) => present.some((login) => sameLogin(login, member.login)));
  const subjectsHere = new Set(here.flatMap((member) => member.domains.map((domain) => domain.trim())));
  const fit: Ticket[] = [];
  const absentSubjects: string[] = [];
  let absent = 0;
  let waiting = 0;
  for (const ticket of open) {
    if (waitsForAnother(ticket, open)) waiting += 1;
    else if (ticket.noDomain || ticket.domains.length === 0 || ticket.domains.some((domain) => subjectsHere.has(domain.trim()))) fit.push(ticket);
    else {
      absent += 1;
      for (const domain of ticket.domains.map((subject) => subject.trim())) if (!absentSubjects.includes(domain)) absentSubjects.push(domain);
    }
  }
  fit.sort((a, b) => a.id.number - b.id.number);
  return { fit, absent: { count: absent, subjects: absentSubjects }, waiting };
}

/** "a", "a or b", "a, b or c". */
function either(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** "7 open tickets fit": the count of tickets that fit, as a phrase. */
export function fitPhrase(count: number): string {
  return count === 0 ? 'No open ticket fits' : `${count} open ${plural(count, 'ticket fits', 'tickets fit')}`;
}

/**
 * The counts in step 1, as the prototype gives them: the lead ("7 open tickets fit the people here.") and the rest
 * ("1 more needs operations (nobody here) · 1 waits for another ticket."), empty when there is no rest.
 */
export function fitWords(result: TicketsForPeople): { lead: string; rest: string } {
  const lead = `${fitPhrase(result.fit.length)} the people here.`;
  const { count, subjects } = result.absent;
  const parts = [
    ...(count > 0 ? [`${count} more ${plural(count, 'needs', 'need')} ${either(subjects)} (nobody here)`] : []),
    ...(result.waiting > 0 ? [`${result.waiting} ${plural(result.waiting, 'waits', 'wait')} for another ticket`] : []),
  ];
  return { lead, rest: parts.length === 0 ? '' : `${parts.join(' · ')}.` };
}
