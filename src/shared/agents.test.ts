import { describe, expect, it } from 'vitest';
import { AGENT_STATES, agentTitle, isRunning, waitsForPerson } from './agents';

describe('agentTitle', () => {
  it('names an interview agent\'s tab "Interview · <ticket>"', () => {
    expect(agentTitle('grilling', 'Login flow')).toBe('Interview · Login flow');
  });

  it('names a generic agent\'s tab by the given name alone', () => {
    expect(agentTitle('generic', 'Sample customer email')).toBe('Sample customer email');
  });

  it.each([
    ['research', 'Research · Login flow'],
    ['prototype', 'Prototype · Login flow'],
    ['task', 'Task · Login flow'],
    ['support', 'Support · Login flow'],
  ] as const)('keeps "<Kind> · <ticket>" with the kind capitalised for a %s agent', (kind, title) => {
    expect(agentTitle(kind, 'Login flow')).toBe(title);
  });
});

describe('waitsForPerson', () => {
  it('is true exactly for an agent that needs the person, has finished or is paused', () => {
    expect(AGENT_STATES.map((state) => [state, waitsForPerson(state)])).toEqual([
      ['working', false],
      ['needs-you', true],
      ['finished', true],
      ['stopped', false],
      ['failed', false],
      ['paused', true],
    ]);
  });
});

describe('isRunning', () => {
  it('is false exactly for a stopped or failed agent, and true for a record in the older shape with no state', () => {
    expect(AGENT_STATES.map((state) => [state, isRunning({ state })])).toEqual([
      ['working', true],
      ['needs-you', true],
      ['finished', true],
      ['stopped', false],
      ['failed', false],
      ['paused', true],
    ]);
    expect(isRunning({})).toBe(true);
  });
});
