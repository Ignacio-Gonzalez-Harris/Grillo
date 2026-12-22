/**
 * How far the project is, in the words of Home (prototype `screen-home`): the five steps from idea to PRD, and the
 * sentence, the bar and the numbers of "Where the project stands". Plain functions from the shared reading; page.ts
 * draws them.
 */
import { NOT_RECORDED, wordedDate } from '../../project-summary/dates';
import type { ProjectDetails, ProjectReading, Stage } from '../../project-summary/reading';
import type { JourneyStep, ProgressPart } from '../../theme/components';
import { counted, isOrAre, scoreText, works, type Destination } from './words';

/** A number that opens its page. */
export interface Fact {
  value: string;
  what: string;
  to: Destination;
}

export interface BarPart {
  kind: ProgressPart['kind'];
  count: number;
  words: string;
}

export interface Standing {
  title: string;
  lead: string;
  /** An agent on this laptop is building the tickets, so the lead gets a spinner. */
  working: boolean;
  /** Null while there is no ticket to show a bar of. */
  bar: { summary: string; parts: BarPart[] } | null;
  facts: Fact[];
  note: string;
}

export interface StepWords {
  label: string;
  state: JourneyStep['state'];
  /** The page where the step happens; none for a step that has not begun. */
  to?: Destination;
}

const isBuilding = (stage: Stage): boolean => stage === 'building' || stage === 'building-needs-you';

// ---------- Where the project stands ----------

function buildingLead({ stage, counts, agents }: ProjectReading): string {
  const soFar = counts.tickets === 0 ? '' : ` ${counts.tickets} so far.`;
  if (stage === 'building-needs-you') return `Building the tickets…${soFar} Paused until you reply.`;
  if (!works(agents.building)) return 'The numbers appear when the tickets are built.';
  return `Building the tickets…${soFar} The numbers appear when all of them are built.`;
}

function leadOf(reading: ProjectReading): string {
  if (isBuilding(reading.stage)) return buildingLead(reading);
  const { settled, tickets } = reading.counts;
  if (tickets === 0) return 'There is no ticket to answer.';
  if (settled === tickets) return `${tickets === 1 ? 'The only ticket is' : `All ${tickets} tickets are`} settled (all their questions answered).`;
  if (settled === 0) return `${tickets === 1 ? 'The only ticket is not' : `None of the ${tickets} tickets is`} settled yet (settled: all its questions answered).`;
  return `${settled} of ${tickets} tickets ${isOrAre(settled)} settled (all ${settled === 1 ? 'its' : 'their'} questions answered). A ticket is a group of questions on one topic.`;
}

function barOf({ stage, counts }: ProjectReading): Standing['bar'] {
  if (isBuilding(stage) || counts.tickets === 0) return null;
  const { settled, withSomeone, withYou, free, waitingOnAnother } = counts;
  const parts: BarPart[] = [
    { kind: 'settled', count: settled, words: `${settled} settled` },
    { kind: 'with', count: withSomeone, words: `${withSomeone} with someone${withYou === 0 ? '' : ` (${withYou} with you)`}` },
    { kind: 'free', count: free, words: `${free} free${stage === 'not-sorted' && free > 0 ? ', not sorted yet' : ''}` },
    { kind: 'waiting', count: waitingOnAnother, words: `${waitingOnAnother} waiting on another ticket` },
  ];
  return { summary: `Of ${counted(counts.tickets, 'ticket')}: ${parts.map(({ words }) => words).join(', ')}`, parts };
}

function fogFact({ counts: { fog } }: ProjectReading): Fact {
  const what = fog === 0 ? 'topics unclear: no fog is left' : `${fog === 1 ? 'topic' : 'topics'} still unclear (Fog: too unclear to ask about yet)`;
  return { value: String(fog), what, to: { page: 'map' } };
}

function sourcesFact({ counts: { sources } }: ProjectReading): Fact {
  return { value: String(sources), what: sources === 1 ? 'source (where an answer came from)' : 'sources (where every answer came from)', to: { page: 'map' } };
}

function prdFact({ stage, prd, agents }: ProjectReading): Fact {
  const to: Destination = { page: 'prd' };
  if (prd !== null) {
    const written = wordedDate(prd.date);
    const score = scoreText(prd);
    const what = ['PRD', ...(written === NOT_RECORDED ? [] : [`written ${written}`]), ...(score === null ? [] : [`score ${score}`])].join(' · ');
    return { value: `Version ${prd.number}`, what, to };
  }
  if (stage === 'writing-prd' && works(agents.prdWriter)) return { value: 'Writing…', what: 'PRD: being written now', to };
  return { value: 'Not yet', what: stage === 'fog-left' ? 'PRD: waits until no fog is left' : 'PRD: not written yet', to };
}

function noteOf({ stage, prd, agents }: ProjectReading): string {
  if (stage === 'closed') return 'Nothing changes while the project is closed.';
  if (stage === 'prd-ready') return 'A ticket that is opened again, or new material, lets you write a new version of the PRD.';
  if (stage === 'writing-prd' && prd === null && works(agents.prdWriter)) return 'Every ticket is settled and no fog is left, so Grillo started writing the PRD by itself.';
  return 'Grillo writes the PRD by itself when every ticket is settled and no fog is left.';
}

export function standingOf(reading: ProjectReading): Standing {
  const { stage, agents } = reading;
  return {
    title: stage === 'closed' ? 'Where the project stood when it was closed' : 'Where the project stands',
    lead: leadOf(reading),
    working: stage === 'building' && works(agents.building),
    bar: barOf(reading),
    facts: [...(isBuilding(stage) ? [] : [fogFact(reading)]), sourcesFact(reading), prdFact(reading)],
    note: noteOf(reading),
  };
}

// ---------- The five steps ----------

/** How many of the five steps are done. A closed project can have stopped at any of them. */
function stepsDone({ stage, counts, prd }: ProjectReading, { sorted }: Pick<ProjectDetails, 'sorted'>): number {
  switch (stage) {
    case 'building':
    case 'building-needs-you':
      return 1;
    case 'not-sorted':
      return 2;
    case 'answering':
    case 'fog-left':
      return 3;
    case 'writing-prd':
    case 'prd-ready':
      return 4;
    case 'closed':
      if (prd !== null) return 5;
      if (counts.tickets === 0) return 1;
      if (counts.settled === counts.tickets && counts.fog === 0) return 4;
      return sorted ? 3 : 2;
  }
}

function currentPrdWords({ stage, prd, agents }: ProjectReading): string {
  if (stage === 'prd-ready' && prd !== null) return `PRD · version ${prd.number} is ready`;
  return works(agents.prdWriter) ? 'PRD · being written' : 'PRD · not written yet';
}

/** The words of each step in the three states it can be in, and the page it opens. */
function stepTexts(reading: ProjectReading): Array<Record<JourneyStep['state'], string> & { to: Destination }> {
  const { stage, counts, prd } = reading;
  const settled = `${counts.settled} of ${counts.tickets}`;
  const answering = stage === 'fog-left' ? `${counted(counts.fog, 'topic')} unclear` : settled;
  return [
    { done: 'Idea', current: 'Idea', todo: 'Idea', to: { page: 'map' } },
    { done: 'Tickets built', current: 'Building the tickets', todo: 'Build the tickets', to: { page: isBuilding(stage) ? 'map' : 'tickets' } },
    { done: 'Sorted by subject', current: 'Sort by subject', todo: 'Sort by subject', to: { page: 'tickets' } },
    { done: `Answered · ${settled}`, current: `Answering · ${answering}`, todo: 'Answering', to: { page: stage === 'fog-left' ? 'map' : 'tickets' } },
    { done: `PRD · version ${prd?.number}`, current: currentPrdWords(reading), todo: 'PRD', to: { page: 'prd' } },
  ];
}

export function stepsOf(reading: ProjectReading, details: Pick<ProjectDetails, 'sorted'>): StepWords[] {
  const done = stepsDone(reading, details);
  return stepTexts(reading).map(({ to, ...words }, index) => {
    if (index < done) return { label: words.done, state: 'done', to };
    // A closed project is on no step: what was not done stays undone.
    if (index === done && reading.stage !== 'closed') return { label: words.current, state: 'current', to };
    return { label: words.todo, state: 'todo' };
  });
}
