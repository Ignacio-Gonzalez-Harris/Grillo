import { describe, expect, it } from 'vitest';
import type { Member } from '../../../main/store/types';
import type { PeopleFacts, PlaceFacts } from './read';
import { ClosingFailure, type TicketCount } from './closing';
import {
  askForButton,
  askForLead,
  closeAccessOf,
  closeRowWords,
  closingFailedWords,
  creatorOf,
  inProjectWords,
  inviteAccessOf,
  keptWords,
  technicalLines,
  ticketsLine,
  visibilityWords,
  waitingWords,
  type CloseAccess,
} from './words';

// Made-up projects and members only; built from the laptop's own clock parts, so the cases hold in every time zone.
const PROJECT = 'example-org/sample-project-1';
const NAME = 'sample-project-1';
const NOW = new Date(2026, 9, 23, 10);
const at = (day: number, hour = 9, minute = 0): string => new Date(2026, 9, day, hour, minute).toISOString();

const member = (login: string, { invitedAt = null, joinedAt = null }: Partial<Pick<Member, 'invitedAt' | 'joinedAt'>> = {}): Member => ({
  login,
  name: null,
  email: null,
  role: '',
  domains: [],
  invitedAt,
  invitedBy: null,
  joinedAt,
  status: invitedAt !== null && joinedAt === null ? 'invited' : 'joined',
});

const facts = (extra: Partial<PeopleFacts> = {}): PeopleFacts => ({
  project: PROJECT,
  name: 'Sample project',
  archived: false,
  members: [member('ada'), member('ben')],
  me: member('ada'),
  permission: 'admin',
  isPublic: false,
  ...extra,
});

const place = (extra: Partial<PlaceFacts> = {}): PlaceFacts => ({
  personal: false,
  createdByGrillo: true,
  mainProtected: false,
  createdAt: at(20),
  managers: [],
  ...extra,
});

describe('the last column of the table', () => {
  it.each<[string, Member[], string[]]>([
    [
      'the creator is the earliest of those who joined without an invitation',
      [member('ben', { joinedAt: at(21) }), member('ada', { joinedAt: at(20) }), member('carla', { invitedAt: at(20, 7), joinedAt: at(20, 8) })],
      ['Joined 21 Oct 2026', 'Created it on 20 Oct 2026', 'Joined 20 Oct 2026'],
    ],
    [
      'an invited person: how long ago',
      [member('ada', { joinedAt: at(23) }), member('raj', { invitedAt: at(20) }), member('mei', { invitedAt: at(23, 9, 58) }), member('cleo', { invitedAt: at(23, 10) })],
      ['Created it on 23 Oct 2026', 'Invited 3 days ago', 'Invited today', 'Invited just now'],
    ],
    ['no date in a project from before the dates were kept', [member('ada'), member('ben')], ['Joined', 'Joined']],
    [
      'no date where the stored one cannot be read',
      [member('ada', { joinedAt: 'not a date' }), member('raj', { invitedAt: 'not a date' })],
      ['Joined', 'Invited, not joined yet'],
    ],
  ])('%s', (_case, members, words) => {
    expect(members.map((one) => inProjectWords(one, creatorOf(members), NOW))).toEqual(words);
  });

  it('says when the others see a person whose line waits for approval, by their real name when it is known', () => {
    const ben = { ...member('ben-o', { invitedAt: at(23, 9) }), name: 'Ben Example' };
    expect(waitingWords(ben, null, NOW)).toBe('Invited today. Others see Ben Example here once the change is approved.');
    expect(waitingWords(member('raj-p', { invitedAt: at(23, 10) }), null, NOW)).toBe('Invited just now. Others see raj-p here once the change is approved.');
  });
});

describe('whether the person may invite', () => {
  it('needs an admin; anyone else lists the people to ask for, with who can invite as GitHub told', () => {
    expect(inviteAccessOf(facts(), null)).toEqual({ state: 'allowed' });
    expect(inviteAccessOf(facts({ permission: { error: 'HTTP 502: Bad Gateway' } }), null)).toEqual({ state: 'unknown', problem: 'HTTP 502: Bad Gateway' });
    expect(inviteAccessOf(facts({ permission: 'write' }), place())).toEqual({ state: 'ask', permission: 'write', managers: { people: [], personal: false } });
    expect(inviteAccessOf(facts({ permission: 'write' }), null)).toEqual({ state: 'ask', permission: 'write', managers: null });
    const managers = [{ login: 'ben', name: 'Ben Example' }, { login: 'cleo', name: null }];
    expect(inviteAccessOf(facts({ permission: 'read' }), place({ managers, personal: true }))).toEqual({ state: 'ask', permission: 'read', managers: { people: managers, personal: true } });
    expect(inviteAccessOf(facts({ permission: 'write', archived: true }), place({ managers }))).toEqual({ state: 'blocked', reason: 'Closed project. Reopen it to invite people.' });
  });

  it.each<[string, 'write' | 'read', string]>([
    ['may change it', 'write', 'You cannot invite people to this project yourself: you can change it but not manage it. Its admin can: Ben Example. List the people you want, then send the message.'],
    ['may only read it', 'read', 'You cannot invite people to this project yourself: you can only read it. Its admin can: Ben Example. List the people you want, then send the message.'],
  ])('says why a person who %s cannot invite', (_case, permission, words) => {
    expect(askForLead(permission, 'Its admin can: Ben Example.')).toBe(words);
  });

  it.each([
    ['the one person who can invite, by name', { people: [{ login: 'ben', name: 'Ben Example' }], personal: true }, 'Copy a message for Ben Example'],
    ['an admin, when there are several', { people: [{ login: 'ben', name: 'Ben Example' }, { login: 'cleo', name: null }], personal: false }, 'Copy a message for an admin'],
    ['an admin, when GitHub named nobody', { people: [], personal: false }, 'Copy a message for an admin'],
    ['an admin, while it is not known', null, 'Copy a message for an admin'],
  ])('the message is copied for %s', (_case, managers, label) => {
    expect(askForButton(managers)).toBe(label);
  });
});

describe('the project settings', () => {
  it.each<[string, Partial<PeopleFacts>, PlaceFacts | null, string]>([
    ['private, with an organisation', {}, place(), 'Only the 2 people in this project can read it. A project that Grillo creates with an organisation is always private.'],
    ['private, in a personal account', {}, place({ personal: true }), 'Only the 2 people in this project can read it.'],
    ['private, one person', { members: [member('ada')] }, null, 'Only the people in this project can read it.'],
    [
      'private, not made by Grillo',
      {},
      place({ createdByGrillo: false }),
      `Only people who can open ${NAME} on GitHub can read it. That is how ${NAME} is set on GitHub; Grillo does not change it.`,
    ],
    ['public', { isPublic: true }, place({ personal: true }), 'Anyone on the internet can read it.'],
    ['not known', { isPublic: null }, place(), 'Grillo could not read this from GitHub now.'],
  ])('who can see it: %s', (_case, extra, where, words) => {
    expect(visibilityWords(facts(extra), where)).toBe(words);
  });

  it.each<[string, PlaceFacts | null, string]>([
    ['with an organisation', place(), 'On GitHub, with the organisation example-org.'],
    ['in a personal account', place({ personal: true }), 'On GitHub, in the personal account example-org.'],
    ['in a project that was there before', place({ createdByGrillo: false }), `On GitHub, inside the existing project ${NAME} of the organisation example-org.`],
    ['when GitHub did not say', null, 'On GitHub, under example-org.'],
    [
      'where changes may wait for approval',
      place({ createdByGrillo: false, mainProtected: true }),
      `On GitHub, inside the existing project ${NAME} of the organisation example-org. Its GitHub rules can ask someone to approve each change, so a change made in Grillo may wait there until it is approved.`,
    ],
  ])('where it is kept: %s', (_case, where, words) => {
    expect(keptWords(PROJECT, where)).toBe(`${words} Every ticket, answer and PRD version is saved there, so nothing lives only on this laptop.`);
  });

  it.each<[string, PlaceFacts | null | undefined, string]>([
    ['saves go straight in', place(), ' · created 20 Oct 2026\nChanges are saved directly to the main branch.'],
    ['a protected main branch', place({ mainProtected: true }), ' · created 20 Oct 2026\nThe main branch is protected: a change may have to wait for approval as a pull request.'],
    ['a date that cannot be read', place({ createdAt: '' }), '\nChanges are saved directly to the main branch.'],
    ['GitHub did not answer', null, '\nGrillo could not read from GitHub when it was created and how changes are saved.'],
    ['still asking', undefined, ''],
  ])('technical details: %s', (_case, where, rest) => {
    expect(technicalLines(PROJECT, where)).toBe(`https://github.com/${PROJECT}${rest}`);
  });
});

describe('closing and reopening', () => {
  const ben = { login: 'ben', name: 'Ben Example' };
  const mei = { login: 'mei', name: 'Mei Example' };

  it.each<[string, Partial<PeopleFacts>, PlaceFacts | null, CloseAccess]>([
    ['an admin may', {}, place(), { state: 'allowed' }],
    ['GitHub did not say', { permission: { error: 'HTTP 502' } }, place(), { state: 'unknown', reason: 'Grillo could not check on GitHub whether you may close this project.' }],
    [
      'a personal account: its owner, named',
      { permission: 'write' },
      place({ personal: true, managers: [ben] }),
      { state: 'blocked', reason: 'Only Ben Example can close it.', ask: 'Copy a message for Ben Example', message: 'Please close our Grillo project, Sample project.' },
    ],
    [
      'an organisation: the admins GitHub returned',
      { permission: 'write' },
      place({ managers: [ben, mei] }),
      { state: 'blocked', reason: 'Only an admin of Sample project can close it: Ben Example and Mei Example.', ask: 'Copy a message for an admin', message: 'Please close our Grillo project, Sample project.' },
    ],
    [
      'reopening, before GitHub said where it is kept',
      { permission: 'read', archived: true },
      null,
      { state: 'blocked', reason: 'Only an admin of Sample project can reopen it.', ask: 'Copy a message for an admin', message: 'Please reopen our Grillo project, Sample project.' },
    ],
  ])('who may close: %s', (_case, extra, where, access) => {
    expect(closeAccessOf(facts(extra), where)).toEqual(access);
  });

  it('tells the owner of a personal account that they can reopen it', () => {
    expect(closeRowWords(facts(), place({ personal: true, managers: [{ login: 'ada', name: null }] }))).toMatch(/ You can reopen it at any time\.$/);
  });

  it.each<[string, TicketCount, string]>([
    ['one open, nobody holds it', { total: 3, open: 1, held: [] }, '1 ticket is still open.'],
    ['every open one held', { total: 2, open: 2, held: [{ login: 'ben', count: 2 }] }, '2 tickets are still open: 2 with ben.'],
    ['the only ticket settled', { total: 1, open: 0, held: [] }, 'The only ticket is settled.'],
    ['none yet', { total: 0, open: 0, held: [] }, 'There are no tickets yet.'],
  ])('the tickets line: %s', (_case, count, line) => {
    expect(ticketsLine(count, [member('ada')])).toBe(line);
  });

  it.each<[string, ClosingFailure, string]>([
    ['refused with no agent running', new ClosingFailure('close', 0, 0, new Error('x')), 'Grillo could not close the project. It is still open.'],
    ['refused after one agent stopped', new ClosingFailure('close', 1, 1, new Error('x')), 'Grillo could not close the project. It is still open, and its agent was stopped.'],
    [
      'the agents could not be read',
      new ClosingFailure('agents', 0, null, new Error('x')),
      'Grillo could not read which agents are running in this project, so it did not close it. The project is still open, and no agent was stopped.',
    ],
    [
      'an agent would not stop',
      new ClosingFailure('agents', 1, 2, new Error('x')),
      'Grillo could not stop every agent running in this project, so it did not close it. The project is still open; 1 of its 2 agents was stopped.',
    ],
  ])('after a failed close: %s', (_case, failure, words) => {
    expect(closingFailedWords(failure)).toBe(words);
  });
});
