import { describe, expect, it } from 'vitest';
import { createMeetingAgents } from '../meeting-agents';
import { createMeetingController } from '../meeting-controller';
import { recordHeardAnswer } from './heard-answer';

// Made-up meeting, agent and member only.
const MEETING = 'meeting-sample-1';
const AGENT = 'agent-sample-1';
const AT = new Date('2026-12-28T10:13:05.000Z');

function place() {
  const controller = createMeetingController({
    agents: createMeetingAgents(),
    capture: () => {
      throw new Error('No sound is captured in these tests.');
    },
  });
  return controller.livePage(MEETING, AGENT);
}

describe('"Record this answer", shared by the Meeting page and the chat view', () => {
  it('waits for the agent from before the answer goes, so a page drawn meanwhile offers no second press', async () => {
    const kept = place();
    const whileSending: unknown[] = [];

    await recordHeardAnswer({
      session: {
        recordAnswer: async (agent, answerFrom) => {
          whileSending.push({ agent, answerFrom, writing: kept.writing, fromTalk: kept.fromTalk });
        },
      },
      place: kept,
      agent: AGENT,
      answerFrom: ['ada-example'],
      talk: '00:42',
      now: () => AT,
    });

    const waiting = { agent: AGENT, since: AT.toISOString(), talk: '00:42' };
    expect(whileSending).toEqual([{ agent: AGENT, answerFrom: ['ada-example'], writing: waiting, fromTalk: true }]);
    expect(kept.writing).toEqual(waiting);
  });

  it('puts the place back as it was when the session refuses the answer, and rejects with the refusal', async () => {
    const kept = place();
    kept.fromTalk = false;

    const sent = recordHeardAnswer({
      session: { recordAnswer: () => Promise.reject(new Error('Sample refusal')) },
      place: kept,
      agent: AGENT,
      answerFrom: [],
      talk: null,
      now: () => AT,
    });

    await expect(sent).rejects.toThrow('Sample refusal');
    expect({ writing: kept.writing, fromTalk: kept.fromTalk }).toEqual({ writing: null, fromTalk: false });
  });
});
