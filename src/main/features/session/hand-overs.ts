/**
 * What the meeting agents handed the screen during one meeting, as the main process remembers it: the moment it first
 * saw each agent ask its question at hand, each outcome it wrote once, and how many questions were answered and
 * skipped (`resources/skills/README.md`, Agent-to-screen protocol). Kept in memory for the running meeting; nothing is stored.
 * The agents wrote all of it, so an outcome that cannot be true (a question of a ticket the agent was never seen
 * holding, a "no ticket" note while it holds one) counts as nothing said.
 */
import type { AgentId } from '../../../shared/agents';
import type { AgentOutcome, QuestionAtHand, QuestionCounts, SeenOutcome } from '../../../shared/session';
import { parseQuestionCode } from '../../store/github/issues/bodies';
import { type AskedQuestion, outcomeFrom, type TicketHold } from './holds';

/** One reading of what an agent's files say. */
export interface HandOver {
  /** The agent's ticket at hand: the newest it holds; null while it holds none. */
  ticket: number | null;
  /** The question it says it asks on that ticket; null until it has said. */
  question: QuestionAtHand | null;
  /** The last outcome it said that still stands; null when it said none, or only a "no ticket" note from before it took one. */
  outcome: SeenOutcome | null;
  /** The outcomes this reading is the first to see, in the order the agent wrote them. */
  newOutcomes: SeenOutcome[];
}

export interface HandOvers {
  /**
   * Takes in what the agent's hold folders say at `now` and its outcomes file as written so far (`readOutcomes`), and
   * gives back what the screen may show.
   */
  read(agentId: AgentId, held: readonly TicketHold[], outcomes: string | undefined, now: Date): HandOver;
  counts(): QuestionCounts;
  /** The codes of the questions answered, and of those skipped and not answered since, each once, in the order said. */
  questions(): { answered: string[]; skipped: string[] };
  /** Every ticket an agent was seen holding in the meeting, lowest number first. */
  tickets(): number[];
}

/** What the meeting remembers of one agent. */
interface AgentTrace {
  /** Every ticket the agent was seen holding. */
  tickets: Set<number>;
  /** The question at hand as last read, and the moment it was first seen. */
  asked?: { question: string; at: string };
  /** The outcomes file as far as it was taken in: every whole line of the longest reading so far. */
  taken: string;
  /** The last outcome that stood. */
  outcome?: SeenOutcome;
}

const LINE_END = '\n';

function isNoTicketNote(outcome: AgentOutcome): boolean {
  return outcome.kind === 'nothing-fits' || outcome.kind === 'everything-answered';
}

/** The same question as long as the ticket and the code are (or the place, in the older form with no code). */
function nameOf(ticket: number, question: AskedQuestion): string {
  return `${ticket} ${question.code ?? `at ${question.at}`}`;
}

export function createHandOvers(): HandOvers {
  const traces = new Map<AgentId, AgentTrace>();
  const answered = new Set<string>();
  const skipped = new Set<string>();

  function traceOf(agentId: AgentId): AgentTrace {
    let trace = traces.get(agentId);
    if (!trace) {
      trace = { tickets: new Set(), taken: '' };
      traces.set(agentId, trace);
    }
    return trace;
  }

  function asked(trace: AgentTrace, ticket: number, question: AskedQuestion, now: Date): QuestionAtHand {
    const name = nameOf(ticket, question);
    if (trace.asked?.question !== name) trace.asked = { question: name, at: now.toISOString() };
    const { at, of, code, options = [] } = question;
    return { ticket, at, of, ...(code === undefined ? {} : { code }), options: [...options], askedAt: trace.asked.at };
  }

  /**
   * The lines added to the agent's outcomes file since it was last read. A line still being written waits for its
   * line break, and a reading that arrives late, with less than one already taken in, adds nothing. A file that no
   * longer starts as it did was written anew: all of it is said again.
   */
  function addedLines(trace: AgentTrace, outcomes: string | undefined): string[] {
    const written = outcomes ?? '';
    const whole = written.slice(0, written.lastIndexOf(LINE_END) + 1);
    const { taken } = trace;
    if (taken.startsWith(whole)) return [];
    trace.taken = whole;
    const added = whole.startsWith(taken) ? whole.slice(taken.length) : whole;
    return added.split(LINE_END).filter((line) => line.trim() !== '');
  }

  /**
   * Whether what the agent says can be true: an answer recorded or a question skipped on a ticket it was seen
   * holding; a "no ticket" note as the last thing it said, while it holds none.
   */
  function stands(trace: AgentTrace, outcome: AgentOutcome, saidLast: boolean, holdsTicket: boolean): boolean {
    if (outcome.kind === 'not-recorded') return true;
    if (outcome.kind === 'recorded' || outcome.kind === 'skipped') {
      const ticket = parseQuestionCode(outcome.question)?.ticket;
      return ticket !== undefined && trace.tickets.has(ticket);
    }
    return saidLast && !holdsTicket;
  }

  /** A question is answered or skipped once, however often it is said; answered after a skip, it is no longer skipped. */
  function count(outcome: AgentOutcome): void {
    if (outcome.kind === 'recorded') {
      answered.add(outcome.question);
      skipped.delete(outcome.question);
    } else if (outcome.kind === 'skipped' && !answered.has(outcome.question)) {
      skipped.add(outcome.question);
    }
  }

  /** The outcomes added to the file that stand, each seen at `now`, remembered and counted. */
  function takeIn(trace: AgentTrace, outcomes: string | undefined, holdsTicket: boolean, now: Date): SeenOutcome[] {
    const lines = addedLines(trace, outcomes);
    const seen: SeenOutcome[] = [];
    for (const [index, line] of lines.entries()) {
      const outcome = outcomeFrom(line);
      if (outcome === undefined || !stands(trace, outcome, index === lines.length - 1, holdsTicket)) continue;
      trace.outcome = { ...outcome, at: now.toISOString() };
      seen.push({ ...trace.outcome });
      count(outcome);
    }
    return seen;
  }

  return {
    read(agentId, held, outcomes, now) {
      const trace = traceOf(agentId);
      for (const hold of held) trace.tickets.add(hold.ticket);
      const atHand = [...held].sort((a, b) => b.heldAt - a.heldAt).at(0);
      const holdsTicket = atHand !== undefined;
      const newOutcomes = takeIn(trace, outcomes, holdsTicket, now);
      const last = trace.outcome;
      return {
        ticket: atHand?.ticket ?? null,
        question: atHand?.question ? asked(trace, atHand.ticket, atHand.question, now) : null,
        outcome: last === undefined || (holdsTicket && isNoTicketNote(last)) ? null : { ...last },
        newOutcomes,
      };
    },

    counts() {
      return { answered: answered.size, skipped: skipped.size };
    },

    questions() {
      return { answered: [...answered], skipped: [...skipped] };
    },

    tickets() {
      const seen = new Set([...traces.values()].flatMap((trace) => [...trace.tickets]));
      return [...seen].sort((a, b) => a - b);
    },
  };
}
