import { describe, expect, it } from 'vitest';
import type { TicketId } from '../../../main/store/types';
import { createFakeGrillo } from '../../project-summary/fake-grillo';
import { keepUnsavedAnswer, readUnsavedAnswers } from './unsaved-answers';

// Made-up projects and tickets only.
const FOUR: TicketId = { project: 'example-org/sample-project-1', number: 4 };
const FIVE: TicketId = { project: 'example-org/sample-project-1', number: 5 };

describe('answers not yet saved, kept on this laptop', () => {
  it('keeps two questions written at the same moment, and forgets each down to an empty key', async () => {
    const fake = createFakeGrillo();

    await Promise.all([keepUnsavedAnswer(fake.grillo, FOUR, 'Q4.1', 'Sample one.'), keepUnsavedAnswer(fake.grillo, FOUR, 'Q4.2', 'Sample two.')]);
    await keepUnsavedAnswer(fake.grillo, FIVE, 'Q5.1', 'Sample five.');
    expect(Object.fromEntries(await readUnsavedAnswers(fake.grillo, FOUR))).toEqual({ 'Q4.1': 'Sample one.', 'Q4.2': 'Sample two.' });

    await keepUnsavedAnswer(fake.grillo, FOUR, 'Q4.1', null);
    await keepUnsavedAnswer(fake.grillo, FOUR, 'Q4.2', '');
    expect(fake.settings.get('unsavedAnswers')).toEqual({ 'example-org/sample-project-1': { '5': { 'Q5.1': 'Sample five.' } } });
    await keepUnsavedAnswer(fake.grillo, FIVE, 'Q5.1', null);
    expect(fake.settings.get('unsavedAnswers')).toEqual({});
  });

  it.each([
    ['nothing kept', undefined],
    ['a value that is no object', 'Sample text'],
    ['a list', [{ 'Q4.1': 'Sample' }]],
    ['a project that is null', { 'example-org/sample-project-1': null }],
    ['a ticket that is a list', { 'example-org/sample-project-1': { '4': ['Sample'] } }],
  ])('reads %s as no kept answers', async (_case, stored) => {
    const fake = createFakeGrillo();
    if (stored !== undefined) fake.settings.set('unsavedAnswers', stored);

    expect(await readUnsavedAnswers(fake.grillo, FOUR)).toEqual(new Map());
  });

  it('reads only the texts of a ticket left with other values beside them, and keeps the readable ones when it writes', async () => {
    const fake = createFakeGrillo();
    fake.settings.set('unsavedAnswers', { 'example-org/sample-project-1': { '4': { 'Q4.1': 'Sample kept.', 'Q4.2': 7, 'Q4.3': null, 'Q4.4': '' } } });

    expect(Object.fromEntries(await readUnsavedAnswers(fake.grillo, FOUR))).toEqual({ 'Q4.1': 'Sample kept.' });
    await keepUnsavedAnswer(fake.grillo, FOUR, 'Q4.5', 'Sample new.');
    expect(fake.settings.get('unsavedAnswers')).toEqual({ 'example-org/sample-project-1': { '4': { 'Q4.1': 'Sample kept.', 'Q4.5': 'Sample new.' } } });
  });

  it('refuses a write the laptop refuses, and still makes the next one', async () => {
    const fake = createFakeGrillo();
    const invoke = fake.grillo.invoke.bind(fake.grillo);
    let refuse = true;
    fake.grillo.invoke = (async (channel: string, payload: unknown) => {
      if (channel === 'settings:set' && refuse) {
        refuse = false;
        throw new Error('Sample disk full');
      }
      return (invoke as (c: string, p: unknown) => Promise<unknown>)(channel, payload);
    }) as typeof fake.grillo.invoke;

    await expect(keepUnsavedAnswer(fake.grillo, FOUR, 'Q4.1', 'Sample one.')).rejects.toThrow('Sample disk full');
    await keepUnsavedAnswer(fake.grillo, FOUR, 'Q4.2', 'Sample two.');
    expect(Object.fromEntries(await readUnsavedAnswers(fake.grillo, FOUR))).toEqual({ 'Q4.2': 'Sample two.' });
  });
});
