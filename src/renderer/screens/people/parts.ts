/** Small parts the cards of the People page share. */
import { element, type Content } from '../../theme/components';

/** How many colours the subject tags have; a fifth subject takes the first colour again. */
const TAG_COLOURS = 4;

/** The colour class of a subject, the same one wherever the page shows it. */
export type SubjectColours = (subject: string) => string;

/** In the order the members declare their subjects, as on Home, so a subject keeps its colour from page to page. */
export function subjectColoursOf(members: readonly { domains: readonly string[] }[]): SubjectColours {
  const subjects = [...new Set(members.flatMap(({ domains }) => domains))];
  return (subject) => `d${(Math.max(0, subjects.indexOf(subject)) % TAG_COLOURS) + 1}`;
}

export const unset = (): HTMLElement => element('span', ['muted'], ['Not set yet']);

export function subjectTags(subjects: readonly string[], colours: SubjectColours): HTMLElement {
  if (subjects.length === 0) return unset();
  return element('span', ['row'], subjects.map((subject) => element('span', ['tag', colours(subject)], [subject])));
}

/** A card that a screen reader finds by its title; what goes under the title goes into `body`. `aside` stands beside it. */
export function region(id: string, title: string, aside: Content = []): { el: HTMLElement; body: HTMLElement } {
  const heading = element('h3', ['m0', 'fill'], [title]);
  heading.id = `people-${id}`;
  const body = element('div', ['stack']);
  const el = element('div', ['card', 'stack'], [aside.length === 0 ? heading : element('div', ['row'], [heading, ...aside]), body]);
  el.setAttribute('role', 'region');
  el.setAttribute('aria-labelledby', heading.id);
  return { el, body };
}

/** Each question with its answer. */
export function answers(rows: ReadonlyArray<[question: string, answer: Node | string]>): HTMLElement {
  return element('dl', ['answers'], rows.flatMap(([question, answer]) => [element('dt', [], [question]), element('dd', [], [answer])]));
}
