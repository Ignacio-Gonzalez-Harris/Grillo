/**
 * The words of Help, kept inside the app as plain text (UX prototype `docs/ux/prototypes/grillo/index.html`, screen
 * screen-support-agent-tab, states help-panel, how-it-works, words and closed-project). Nothing here needs an agent,
 * a sign-in or a connection. Help states no price, plan or e-mail address, and says nothing about the chat view's
 * switch (decision record for the UX redesign, sections 1 and 11).
 */

export const HELP_TITLE = 'Help';
export const HOW_IT_WORKS_TITLE = 'How Grillo works';
export const WORDS_TITLE = 'Words Grillo uses';
export const ASK_TITLE = 'Ask the support agent';
export const BROKEN_TITLE = 'Something is broken';

export const ASK_BUTTON = 'Ask a question';
export const ALL_HELP = '← All help';
export const OPEN_HOME = 'Open Home';

export const ASK_TEXT = 'An agent (an AI assistant) that answers questions about this project and about how Grillo works. It only reads; it never changes anything.';
export const ASK_TEXT_CLOSED =
  'An agent (an AI assistant) that answers questions about this project and about how Grillo works. This project is closed, and it can still answer: it only reads.';

export const HOW_IT_WORKS_ENTRY = 'Five steps from an idea to the written plan. Plain text: it works even when no agent can run.';
export const WORDS_ENTRY = 'Ticket, subject, fog, settled and nine more, each in one sentence.';
export const BROKEN_ENTRY = 'Opens Settings, where Grillo checks this laptop and your sign-ins and says what to do.';
export const CLOSING_LINE = 'Closing Help brings you back to the page exactly as you left it.';

export const HOW_IT_WORKS_INTRO = 'Grillo turns an idea into a PRD (product requirements document: the written plan) in five steps.';

/** One of the five steps: its lead in bold, then the rest. */
export interface HelpStep {
  lead: string;
  text: string;
}

export const STEPS: readonly HelpStep[] = [
  { lead: 'Someone describes the idea.', text: 'A few sentences are enough. That text is kept as the first source.' },
  {
    lead: 'Grillo turns the idea into tickets.',
    text: 'A ticket is a group of questions on one topic, such as “Who may cancel a booking?”. What is still too unclear to ask about is listed as fog.',
  },
  {
    lead: 'The tickets are sorted by subject.',
    text: 'Everyone says which subjects they know, such as legal or pricing, and sees the tickets on those subjects first.',
  },
  {
    lead: 'People answer the questions.',
    text: 'In their own time, in an interview with an agent (an AI assistant that asks the questions) or in a form; or together, in a meeting that Grillo records and writes down. A ticket with every question answered is settled.',
  },
  { lead: 'Grillo writes the PRD.', text: 'Every statement in it shows the source it came from, and each version gets a score out of 10.' },
];

/** The thirteen words, in the order a person meets them, each with its one sentence. */
export const GLOSSARY: readonly (readonly [word: string, meaning: string])[] = [
  ['Ticket', 'A group of questions on one topic, such as “Who may cancel a booking?”.'],
  ['Subject', 'An area someone knows about, such as legal or pricing; you see the tickets on your subjects first.'],
  ['Map', 'The overview of the whole project: what is settled, what is still being answered and what is still fog.'],
  ['Settled', 'A ticket is settled when every question in it has an answer; its answers go into the PRD.'],
  ['Fog', 'A topic that is still too unclear to ask about; it becomes a ticket once more is known.'],
  ['Out of scope', 'Left out of this project on purpose: its questions are not asked, and it can be brought back.'],
  ['Source', 'Where a piece of information came from (who, when and how), with a short code such as S4.'],
  ['PRD', 'Product requirements document: the written plan Grillo writes from the answers.'],
  ['Agent', 'An AI assistant that does one job for you inside Grillo; the ones that are running are listed after “Agents:”.'],
  ['Interview', 'An agent asks you the questions of one ticket, one at a time, and records your answers.'],
  ['Meeting', 'People answering tickets together, in a room or on a call, while Grillo records and writes the answers down.'],
  ['Hears the meeting', 'The mark on an agent that is listening to the meeting right now.'],
  ['Clash', 'New information that disagrees with an answer already recorded; Grillo shows both and a person decides.'],
];

/** What the support agent will be told about where the person is: the page, and the ticket when one is open. */
export function knowsLine(page: string, ticket: { number: number; title: string | null } | null): string {
  if (ticket === null) return `It will know you are on ${page}.`;
  const looking = ticket.title === null ? `ticket ${ticket.number}` : `“${ticket.title}”`;
  return `It will know you are on ${page}, looking at ${looking}.`;
}

/** Where the project stands: how many of its tickets are settled. */
export function standingLine(name: string, settled: number, tickets: number): string {
  if (tickets === 0) return `${name} has no tickets yet.`;
  return `${name}: ${settled} of its ${tickets} ${tickets === 1 ? 'ticket' : 'tickets'} ${settled === 1 ? 'is' : 'are'} settled.`;
}

/** The words after "Open Home" in the line about the project. */
export const OPEN_HOME_AFTER = ' to see what is next for you.';
