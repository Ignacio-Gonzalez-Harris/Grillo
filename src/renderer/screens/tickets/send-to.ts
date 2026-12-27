/**
 * Who a ticket can be sent to (prototype `screen-ticket-management`, state `send`): the members by name with their role,
 * their subjects and how many open tickets they have, those whose subjects fit the ticket first. A member invited but not
 * joined yet is listed, greyed, with the reason. Exported for the answering page, which offers the same list.
 *
 * Grillo sends no message to the person: they see the ticket at the top of their list the next time they open Grillo.
 */
import type { Login, Member, Ticket } from '../../../main/store/types';
import { button, radioCards, type Content } from '../../theme/components';
import { el } from '../map/view';
import { personWords } from './person-words';
import { sameLogin } from './tickets-data';

export interface SendCandidate {
  login: Login;
  /** By name, the login only for somebody without one. */
  name: string;
  /** "Legal counsel · legal, privacy · has 3 tickets". */
  line: string;
  /** Why they cannot be picked; null when they can. */
  notJoined: string | null;
}

export interface SendList {
  /** The members who share a subject with the ticket. */
  fits: SendCandidate[];
  others: SendCandidate[];
}

/** What the list is worked out from: every ticket, to count each person's, and the project's members. */
export interface SendFacts {
  tickets: readonly Ticket[];
  project: { members: readonly Member[] };
}

const subjectsOf = (domains: readonly string[]): string[] => domains.map((domain) => domain.trim()).filter((domain) => domain !== '');

/** Invited from Grillo and not joined yet; a member with neither fact (an older project) counts as joined. */
const isInvited = (member: Member): boolean => member.status === 'invited';

function ticketCount(count: number): string {
  if (count === 0) return 'has no tickets';
  return count === 1 ? 'has 1 ticket' : `has ${count} tickets`;
}

function candidate(member: Member, { tickets, project }: SendFacts): SendCandidate {
  const name = personWords(member.login, project.members).text;
  const held = tickets.filter((ticket) => ticket.state === 'open' && sameLogin(ticket.assignee, member.login)).length;
  const invited = isInvited(member);
  const subjects = subjectsOf(member.domains);
  const parts = [member.role.trim(), subjects.join(', '), invited ? '' : ticketCount(held)].filter((part) => part !== '');
  return { login: member.login, name, line: parts.join(' · '), notJoined: invited ? `${name} has not joined the project yet.` : null };
}

/** The members a ticket can go to, those whose subjects fit it first; `leaveOut` names who must not be offered. */
export function peopleToSendTo(ticket: Ticket, facts: SendFacts, leaveOut: readonly Login[]): SendList {
  const wanted = new Set(subjectsOf(ticket.domains).map((domain) => domain.toLowerCase()));
  const fitsTicket = (member: Member): boolean => subjectsOf(member.domains).some((domain) => wanted.has(domain.toLowerCase()));
  const offered = facts.project.members.filter((member) => !leaveOut.some((login) => sameLogin(login, member.login)));
  return {
    fits: offered.filter(fitsTicket).map((member) => candidate(member, facts)),
    others: offered.filter((member) => !fitsTicket(member)).map((member) => candidate(member, facts)),
  };
}

/** The note the sender may copy: Grillo itself sends nothing. */
export const sentNote = (ticketTitle: string, projectName: string): string => `I sent you ‘${ticketTitle}’ in Grillo, project ${projectName}.`;

const NO_MESSAGE = 'Grillo sends no message itself.';
const seesIt = (who: string): string => `${who} sees the ticket at the top of their list the next time they open Grillo.`;

export interface SendPickerOptions {
  list: SendList;
  /** The main button's words: "Send", and "Send to Carla Example" once a person is picked. */
  verb: string;
  onPick(person: SendCandidate): void;
  onCancel(): void;
}

let pickers = 0;

/** The body of the "Send this ticket to…" pop-over: one choice per person, then what happens, Cancel and Send. */
export function sendPicker(options: SendPickerOptions): Content {
  const { list } = options;
  pickers += 1;
  const name = `send-to-${pickers}`;
  const everyone = [...list.fits, ...list.others];
  let picked = list.fits.find((person) => person.notJoined === null) ?? null;

  const hint = el('p', 'hint', []);
  const send = button('', { small: true, variant: 'primary', onClick: () => picked && options.onPick(picked) });
  const show = (): void => {
    hint.textContent = `${NO_MESSAGE} ${seesIt(picked?.name ?? 'The person you pick')}`;
    send.textContent = picked ? `${options.verb} to ${picked.name}` : options.verb;
    send.disabled = picked === null;
  };

  const group = (legend: string, people: SendCandidate[]): HTMLFieldSetElement => {
    const cards = radioCards({
      legend,
      name,
      choices: people.map((person) => ({
        value: person.login,
        title: person.name,
        text: person.line === '' ? undefined : person.line,
        checked: person === picked,
        disabled: person.notJoined !== null,
      })),
      onChange: (login) => {
        picked = everyone.find((person) => person.login === login) ?? null;
        show();
      },
    });
    people.forEach((person, index) => {
      if (person.notJoined === null) return;
      const reason = el('p', 'reason', [person.notJoined]);
      reason.id = `${name}-${person.login}`;
      cards.inputs[index].setAttribute('aria-describedby', reason.id);
      cards.root.append(reason);
    });
    return cards.root;
  };

  const groups: HTMLElement[] =
    list.fits.length === 0
      ? [group('Everyone', list.others)]
      : [group('Fits this ticket', list.fits), ...(list.others.length === 0 ? [] : [group('Everyone else', list.others)])];
  const body: Content = everyone.length === 0 ? [el('p', 'muted', ['There is nobody else in the project to send it to.'])] : [el('div', 'tk-pick', groups)];
  show();
  return [...body, hint, el('div', 'actions', [button('Cancel', { small: true, onClick: options.onCancel }), send])];
}
