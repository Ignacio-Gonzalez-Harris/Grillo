import { describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '../../../main/store/memory';
import { StoreError } from '../../../shared/store';
import { newProjectForm } from './form';
import { adminMessage, managersIn, peopleTyped, searchOrganisation, subjectSuggestions, whoCanInvite } from './invitees';

// Made-up people, organisations and projects only.
const BEN = { login: 'ben-example', name: 'Ben Example' };
const CARLA = { login: 'carla-example', name: 'Carla Example' };
const RAJ = { login: 'raj-example', name: null };
const PROJECT = 'example-org/team-code';

const store = () =>
  createMemoryStore({
    seed: {
      people: [
        { ...BEN, organisation: 'example-org' },
        { ...CARLA, organisation: 'example-org' },
        { ...RAJ, organisation: null },
      ],
    },
  });

describe('the people named in the field of step 2', () => {
  it('lists every account GitHub knows, with its real name, and keeps the rest in the field with the reason', async () => {
    expect(await peopleTyped(store(), ' ben-example , Carla-Example ', [], 'ada-example')).toEqual({ added: [BEN, CARLA], left: [], reason: null });
    expect(await peopleTyped(store(), 'ben-example, raj-patel, nobody-example', [], 'ada-example')).toEqual({
      added: [BEN],
      left: ['raj-patel', 'nobody-example'],
      reason: 'No GitHub account is called raj-patel or nobody-example. Correct the names, or empty the field to go on without these people.',
    });
  });

  it.each([
    ['a name listed already, which is taken as it is', 'BEN-EXAMPLE', [BEN], { added: [], left: [], reason: null }],
    ['the same name twice', 'raj-example, raj-example', [], { added: [RAJ], left: [], reason: null }],
    ['the member', 'ada-example', [], { added: [], left: ['ada-example'], reason: 'That is you: you are a member already.' }],
    ['a real name', 'Carla Example', [], { added: [], left: ['Carla Example'], reason: '"Carla Example" is not a GitHub login: letters, digits and single hyphens, and one underscore for a company account.' }],
    ['a line break', 'ben\ncarla', [], { added: [], left: ['ben\ncarla'], reason: '"ben\ncarla" is not a GitHub login: letters, digits and single hyphens, and one underscore for a company account.' }],
    ['only commas', ' , ,', [], { added: [], left: [], reason: null }],
  ])('takes %s', async (_case, typed, listed, answer) => {
    expect(await peopleTyped(store(), typed, listed, 'ada-example')).toEqual(answer);
  });

  it('leaves every name in the field when GitHub does not answer, saying so in its words, and asks nothing for a field with no name', async () => {
    const memory = store();
    const check = vi.spyOn(memory, 'checkAccounts').mockRejectedValue(new StoreError('backend', 'gh api users/ben-example failed (HTTP 502)'));
    expect(await peopleTyped(memory, 'ben-example, carla-example', [], null)).toEqual({
      added: [],
      left: ['ben-example', 'carla-example'],
      reason: 'Grillo could not check ben-example or carla-example on GitHub: gh api users/ben-example failed (HTTP 502). Try again.',
      // Issue 284: the names GitHub gave no answer for, so a draft keeps them listed until it does.
      unanswered: ['ben-example', 'carla-example'],
    });
    check.mockResolvedValue([{ asked: 'ben-example', account: null }]);
    expect((await peopleTyped(memory, 'ben-example, carla-example', [], null)).reason).toBe('Grillo could not check ben-example or carla-example on GitHub: Grillo could not read what GitHub said about these names. Try again.');
    check.mockClear();
    await peopleTyped(memory, '', [], null);
    expect(check).not.toHaveBeenCalled();
  });
});

describe('where the people of an organisation are looked for', () => {
  const organisations = [{ login: 'example-org', name: 'Example Org' }];

  it.each([
    ['a new project kept under an organisation', { organisation: 'example-org' }, 'example-org'],
    ['a new project kept under the own account', { organisation: 'ada-example', ownAccount: 'ada-example' }, null],
    ['a project on GitHub of an organisation, in other capitals', { mode: 'connect' as const, connectTo: 'Example-Org/team-code' }, 'example-org'],
    ['a project on GitHub of a person', { mode: 'connect' as const, connectTo: 'ben-example/notes' }, null],
    ['a project on GitHub not named yet', { mode: 'connect' as const, connectTo: '' }, null],
  ])('%s', (_case, answers, organisation) => {
    expect(searchOrganisation({ ...newProjectForm(['example-org'], null), ...answers }, organisations)).toBe(organisation);
  });
});

describe('the message for whoever can add people', () => {
  const people = [CARLA, RAJ];

  it('names the admins the store returned, or reads as a question to an admin of the project when it named nobody', () => {
    const named = { people: [{ login: 'dana-example', name: 'Dana Example' }], personal: false };
    expect(adminMessage(named, PROJECT, people, 'Sample project 1')).toBe(
      'Hello Dana Example, please add Carla Example (carla-example) and raj-example to example-org/team-code on GitHub, for our Grillo project, Sample project 1.',
    );
    expect(adminMessage({ people: [], personal: false }, PROJECT, people, 'Sample project 1')).toBe(
      'Hello, could an admin of example-org/team-code please add Carla Example (carla-example) and raj-example to it on GitHub, for our Grillo project, Sample project 1?',
    );
    expect(adminMessage(null, PROJECT, [CARLA], ' ')).toBe('Hello, could an admin of example-org/team-code please add Carla Example (carla-example) to it on GitHub, for our Grillo project?');
  });

  it.each([
    ['the owner of a person\'s project', { people: [BEN], personal: true }, 'Its owner can: Ben Example.'],
    ['one admin', { people: [BEN], personal: false }, 'Its admin can: Ben Example.'],
    ['two admins, one with no real name', { people: [BEN, RAJ], personal: false }, 'Its admins can: Ben Example and raj-example.'],
    ['nobody named', { people: [], personal: false }, 'Only an admin of example-org/team-code can.'],
  ])('says who can invite: %s', (_case, managers, words) => {
    expect(whoCanInvite(managers, PROJECT)).toBe(words);
  });

  it.each([
    ['a description with admins', { personal: false, managers: [BEN, { login: '' }, null, { login: 7 }] }, { people: [BEN], personal: false }],
    ['a person\'s project', { personal: true, managers: [{ login: 'ben-example', name: null }] }, { people: [{ login: 'ben-example', name: null }], personal: true }],
    ['no list of managers', { personal: false }, { people: [], personal: false }],
    ['no word on who owns it', { managers: [BEN] }, { people: [], personal: false }],
    ['nothing', null, { people: [], personal: false }],
  ])('reads who can add people from %s, leaving out what is malformed', (_case, description, managers) => {
    expect(managersIn(description)).toEqual(managers);
  });
});

describe('the subjects to click', () => {
  it('offers the fixed list, then the last project\'s subjects, each once and without the ones chosen, whatever their capitals', () => {
    expect(subjectSuggestions(['Product', 'pricing'], ['pricing', 'Design', 'clinics'])).toEqual(['design', 'engineering', 'legal', 'finance', 'operations', 'clinics']);
    expect(subjectSuggestions([], [])).toEqual(['product', 'design', 'engineering', 'legal', 'finance', 'operations']);
  });
});
