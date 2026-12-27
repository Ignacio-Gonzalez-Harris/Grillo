import { describe, expect, it } from 'vitest';
import { createFakeGrillo } from '../../project-summary/fake-grillo';
import { keepAnswerWay, readAnswerWay } from './answer-way';

describe('the way answered last, kept on this laptop', () => {
  it('reads back the way kept, and nothing when none is kept', async () => {
    const fake = createFakeGrillo();
    expect(await readAnswerWay(fake.grillo)).toBeNull();

    await keepAnswerWay(fake.grillo, 'form');
    expect(fake.settings.get('answerWay')).toBe('form');
    expect(await readAnswerWay(fake.grillo)).toBe('form');
  });

  it.each([['Interview'], [' form'], [1], [true], [null], [['form']], [{ way: 'form' }]])('reads %j kept by something else as no way', async (stored) => {
    const fake = createFakeGrillo();
    fake.settings.set('answerWay', stored);
    expect(await readAnswerWay(fake.grillo)).toBeNull();
  });
});
