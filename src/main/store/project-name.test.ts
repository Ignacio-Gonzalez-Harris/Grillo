import { describe, expect, it } from 'vitest';
import { PROJECT_NAME_MAX_LENGTH, projectDescriptionOf, projectNameOfDescription } from './project-name';

describe("the project's name in a GitHub description", () => {
  it('writes the name after a fixed opening', () => {
    expect(projectDescriptionOf('Clinic booking app')).toBe('Grillo project: Clinic booking app');
  });

  it.each([
    ['a plain name', 'Clinic booking app'],
    ['a colon', 'Phase 2: billing'],
    ['the opening itself', 'Grillo project: the sequel'],
    ['a hash, brackets and an equals sign', 'Release #4 [draft] a=b'],
    ['letters outside ASCII', 'Réservations à la clinique'],
    ['the longest name allowed', 'a'.repeat(PROJECT_NAME_MAX_LENGTH)],
  ])('reads a name with %s back from the description Grillo wrote', (_case, name) => {
    expect(projectNameOfDescription(projectDescriptionOf(name))).toBe(name);
  });

  it.each<[string, unknown]>([
    ['no description', null],
    ['an empty description', ''],
    ['a description someone else wrote', 'Booking system for the clinics'],
    ['the opening in another case', 'grillo project: Clinic booking app'],
    ['the opening with no space after the colon', 'Grillo project:Clinic booking app'],
    ['the opening not at the start', 'Our Grillo project: Clinic booking app'],
    ['the opening with nothing after it', 'Grillo project: '],
    ['the opening with only spaces after it', 'Grillo project:    '],
    ['a line break in the name', 'Grillo project: Clinic\nbooking app'],
    ['a name longer than Grillo allows', `Grillo project: ${'a'.repeat(PROJECT_NAME_MAX_LENGTH + 1)}`],
    ['a number', 42],
    ['an object', { name: 'Clinic booking app' }],
  ])('returns nothing for %s', (_case, description) => {
    expect(projectNameOfDescription(description)).toBeNull();
  });
});
