/**
 * Who is here, the same before and during a meeting: the get-ready steps' step 1 and the bar's "Here" pop-over draw
 * one row per member and the counts of the tickets that fit, and save a change of who is here the same way.
 */
import type { Login, Member, Ticket } from '../../../../main/store/types';
import type { SessionClient } from '../../../../shared/session-ipc';
import { badge } from '../../../theme/components';
import { el } from '../../map/view';
import { fitWords, ticketsForPeople } from '../get-ready/fitting';
import type { MeetingController } from '../meeting-controller';
import { firstName, fullName, sameLogin } from './people-words';

const TAG_COLOURS = 4;

export interface MemberRowOptions {
  present: readonly Login[];
  /** The member at this laptop, who runs the meeting: marked "Host". */
  host: Login;
  /** Every subject of the project, in the order first met: a tag's colour follows its place here. */
  declared: readonly string[];
  /** Every tick is off, as while a change is being saved. */
  disabled: boolean;
  /** Makes the ids of the row's parts unique on the page. */
  idPrefix: string;
  onTick(login: Login, on: boolean): void;
}

/** True for a member ticked as here; an invited member, who has not joined, never is. */
export function isTickedHere(member: Member, present: readonly Login[]): boolean {
  return member.status !== 'invited' && present.some((login) => sameLogin(login, member.login));
}

/** How many members are ticked as here. */
export function tickedCount(members: readonly Member[], present: readonly Login[]): number {
  return members.filter((member) => isTickedHere(member, present)).length;
}

/** One member: a tick with their name, their subjects, "Host", and why an invited member cannot be ticked yet. */
export function memberRow(member: Member, options: MemberRowOptions): HTMLLIElement {
  const box = el('input', '');
  box.type = 'checkbox';
  const invited = member.status === 'invited';
  box.checked = isTickedHere(member, options.present);
  box.disabled = options.disabled || invited;
  box.dataset['login'] = member.login;
  box.addEventListener('change', () => options.onTick(member.login, box.checked));
  const name = el('span', '', [fullName(member)]);
  name.title = `GitHub name: ${member.login}`;
  const tags = member.domains.map((domain) => el('span', `tag d${(options.declared.indexOf(domain) % TAG_COLOURS) + 1}`, [domain]));
  const isHost = sameLogin(member.login, options.host);
  const row = el('li', '', [el('label', 'check grow', [box, ' ', name]), ...tags, ...(isHost ? [badge('Host', 'info')] : [])]);
  if (invited) {
    const why = el('p', 'reason full', [`${firstName(member)} has not joined the project yet. ${firstName(member)} can be ticked after joining.`]);
    why.id = `${options.idPrefix}-invited-${member.login}`;
    box.setAttribute('aria-describedby', why.id);
    row.append(badge('Invited'), why);
  }
  return row;
}

/** "7 open tickets fit the people here. 1 more needs operations (nobody here) · 1 waits for another ticket." */
export function countsLine(tickets: readonly Ticket[], members: readonly Member[], present: readonly Login[]): HTMLParagraphElement {
  const counts = fitWords(ticketsForPeople(tickets, members, present));
  return el('p', 'm0 fit-counts', [el('strong', '', [counts.lead]), ...(counts.rest === '' ? [] : [` ${counts.rest}`])]);
}

/** Who is here once `login` is ticked (`on`) or unticked, in the order of the members file, as the meeting keeps it. */
export function presentAfter(members: readonly Member[], before: readonly Login[], login: Login, on: boolean): Login[] {
  const isHere = (member: Member) => (sameLogin(member.login, login) ? on : before.some((other) => sameLogin(other, member.login)));
  return members.filter(isHere).map((member) => member.login);
}

/**
 * Saves who is here to the meeting, then types it into each of the project's meeting agents already told the meeting;
 * one not yet told hears it with the meeting.
 */
export async function savePresent(session: SessionClient, controller: MeetingController, project: string, next: readonly Login[]): Promise<void> {
  await session.setPresent([...next]);
  const told = controller.agents.of(project).filter((id) => controller.agents.greeted(id));
  await Promise.all(told.map((id) => session.typePresent(id, [...next])));
}
