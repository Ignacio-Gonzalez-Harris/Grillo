import { afterEach, describe, expect, it } from 'vitest';
import { openedFromLine, placeFromHandOver, supportFirstMessage, supportPlaces, NO_PLACE } from './support-place';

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

describe('a running support agent opened again from another place', () => {
  const AGENT = 'support-sample-1';
  const MAP = { ...NO_PLACE, page: 'Map' };
  const TICKET_7 = { ...NO_PLACE, page: 'Tickets', ticket: 7 };
  const TICKET_7_LINE = 'Opened from page "Tickets", ticket #7';
  const takeLine = () => supportPlaces.takeDue(AGENT)?.line;

  afterEach(() => supportPlaces.forget(AGENT));

  it('owes the agent the new place once, however often it is opened from there, and nothing for the place it started from', () => {
    supportPlaces.set(AGENT, MAP);
    const startedFrom = supportPlaces.takeDue(AGENT);
    expect(supportPlaces.moveTo(AGENT, MAP)).toBe(false);
    const sameAgain = supportPlaces.takeDue(AGENT);
    expect(supportPlaces.moveTo(AGENT, TICKET_7)).toBe(true);
    supportPlaces.moveTo(AGENT, TICKET_7);
    const lead = supportPlaces.takeDue(AGENT);
    lead?.settle(true);
    supportPlaces.moveTo(AGENT, TICKET_7);

    expect([startedFrom, sameAgain, lead?.line, takeLine()]).toEqual([undefined, undefined, TICKET_7_LINE, undefined]);
  });

  it('owes the place again after a message that did not go, unless the member moved meanwhile', () => {
    supportPlaces.set(AGENT, MAP);
    supportPlaces.moveTo(AGENT, TICKET_7);
    supportPlaces.takeDue(AGENT)?.settle(false);
    const givenBack = supportPlaces.takeDue(AGENT);
    supportPlaces.moveTo(AGENT, { ...NO_PLACE, page: 'People' });
    givenBack?.settle(false);

    expect([givenBack?.line, takeLine()]).toEqual([TICKET_7_LINE, 'Opened from page "People"']);
  });

  it('owes nothing once the member is back where the agent was last told, or comes from no page', () => {
    supportPlaces.set(AGENT, MAP);
    supportPlaces.moveTo(AGENT, TICKET_7);
    supportPlaces.moveTo(AGENT, MAP);
    const backHome = takeLine();
    supportPlaces.moveTo(AGENT, TICKET_7);
    supportPlaces.moveTo(AGENT, NO_PLACE);

    expect([backHome, takeLine()]).toEqual([undefined, undefined]);
  });

  it('shows the new place with no title until the store says it, keeps the title for the same ticket, and owes nothing once forgotten', () => {
    supportPlaces.set(AGENT, { ...TICKET_7, ticketTitle: 'Who may cancel a booking?', closed: false });
    supportPlaces.moveTo(AGENT, TICKET_7);
    const same = supportPlaces.get(AGENT);
    supportPlaces.moveTo(AGENT, { ...TICKET_7, ticket: 8 });
    const moved = supportPlaces.get(AGENT);
    supportPlaces.forget(AGENT);

    expect(same).toMatchObject({ ticket: 7, ticketTitle: 'Who may cancel a booking?', closed: false });
    expect(moved).toMatchObject({ ticket: 8, ticketTitle: null, closed: false });
    expect(takeLine()).toBeUndefined();
  });
});

describe('a support agent started again with "Start it again"', () => {
  const AGENT = 'support-sample-2';
  const MAP = { ...NO_PLACE, page: 'Map' };
  const TICKET_7 = { ...NO_PLACE, page: 'Tickets', ticket: 7 };
  const TICKET_7_LINE = 'Opened from page "Tickets", ticket #7';
  const takeLine = () => supportPlaces.takeDue(AGENT)?.line;

  afterEach(() => supportPlaces.forget(AGENT));

  it('owes the place its page shows once more, since its first message named the first place again', () => {
    supportPlaces.set(AGENT, MAP);
    supportPlaces.moveTo(AGENT, TICKET_7);
    supportPlaces.takeDue(AGENT)?.settle(true);
    supportPlaces.restarted(AGENT);
    const lead = supportPlaces.takeDue(AGENT);
    lead?.settle(true);

    expect([lead?.line, takeLine()]).toEqual([TICKET_7_LINE, undefined]);
  });

  it('owes nothing when its page still shows the place it started from', () => {
    supportPlaces.set(AGENT, TICKET_7);
    supportPlaces.restarted(AGENT);

    expect(takeLine()).toBeUndefined();
  });

  it('owes the place its page shows when it started from no page', () => {
    supportPlaces.set(AGENT, NO_PLACE);
    supportPlaces.moveTo(AGENT, TICKET_7);
    supportPlaces.takeDue(AGENT)?.settle(true);
    supportPlaces.restarted(AGENT);

    expect(takeLine()).toBe(TICKET_7_LINE);
  });

  it('owes nothing, and does not fail, for an agent forgotten before it was started again', () => {
    supportPlaces.set(AGENT, MAP);
    supportPlaces.moveTo(AGENT, TICKET_7);
    supportPlaces.forget(AGENT);

    expect(() => supportPlaces.restarted(AGENT)).not.toThrow();
    expect(takeLine()).toBeUndefined();
  });
});
