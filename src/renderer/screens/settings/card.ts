import { element } from '../../theme/components';

/** One card of the Settings page: a heading that names it, and a status pill beside it when it has a status. */
export interface Card {
  root: HTMLElement;
  setPill(pill: HTMLElement): void;
}

let nextId = 0;

export function card(title: string): Card {
  nextId += 1;
  const heading = element('h3', ['fill'], [title]);
  heading.id = `settings-card-${nextId}`;
  const status = element('span', []);
  status.setAttribute('role', 'status');
  const root = element('div', ['card', 'stack'], [element('div', ['row'], [heading, status])]);
  root.setAttribute('role', 'group');
  root.setAttribute('aria-labelledby', heading.id);
  return {
    root,
    setPill(pill) {
      if (status.textContent !== pill.textContent) status.replaceChildren(pill);
    },
  };
}
