import { describe, expect, it } from 'vitest';
import { openedFromLine, placeFromHandOver, supportFirstMessage, NO_PLACE } from './support-place';

// Made-up pages and tickets only.
describe('where Support was opened from', () => {
  it('tells the agent the page and the ticket in one line after the command, and only the command without a page', () => {
    expect(supportFirstMessage(placeFromHandOver({ project: 'example-org/sample-1', page: 'Tickets', ticket: '7' }))).toBe(
      '/grillo-support Opened from page "Tickets", ticket #7',
    );
    expect(supportFirstMessage(placeFromHandOver({ page: 'Map' }))).toBe('/grillo-support Opened from page "Map"');
    expect(supportFirstMessage(placeFromHandOver({}))).toBe('/grillo-support');
  });

  it.each([
    ['a line break', 'Sample\npage', 'Sample page'],
    ['a carriage return and a tab', 'Sample\r\n\tpage', 'Sample page'],
    ['double quotes', 'The "sample" page', "The 'sample' page"],
    ['brackets, a colon, a hash and an equals sign', 'Interview · [Q7.1]: #7 = sample', 'Interview · [Q7.1]: #7 = sample'],
    ['an escape character', 'Sample\u001b[2Jpage', 'Sample [2Jpage'],
    ['nothing but spaces', '   ', null],
  ])('keeps a page name with %s on one plain line', (_case, page, kept) => {
    expect(placeFromHandOver({ page }).page).toBe(kept);
  });

  it('cuts a very long page name, so the first message stays one short line', () => {
    expect(placeFromHandOver({ page: 'x'.repeat(500) }).page).toHaveLength(80);
  });

  it.each([
    ['zero', '0'],
    ['a negative number', '-7'],
    ['a number with words after it', '7 and more'],
    ['a fraction', '7.5'],
    ['a number too long to be an issue', '12345678901'],
  ])('leaves out a ticket that is %s', (_case, ticket) => {
    expect(placeFromHandOver({ page: 'Tickets', ticket }).ticket).toBeNull();
  });

  it('shows the ticket by its title once known, by number before, and only the page when no ticket was open', () => {
    const place = { ...NO_PLACE, page: 'Tickets', ticket: 7 };
    expect(openedFromLine(place)).toBe('Opened from Tickets · ticket 7');
    expect(openedFromLine({ ...place, ticketTitle: 'Who may cancel a booking?' })).toBe('Opened from Tickets · “Who may cancel a booking?”');
    expect(openedFromLine({ ...place, ticket: null })).toBe('Opened from Tickets');
    expect(openedFromLine(NO_PLACE)).toBeNull();
  });
});
