import { describe, expect, it } from 'vitest';
import { headerOf, loadScreens, navItemOf, registerScreens } from './screens';

const mount = () => undefined;

describe('screen discovery', () => {
  // In tests the `@screens` folder points at src/renderer/app/__fixtures__/screens (see vitest.config.mts),
  // so the real discovery code finds the fixture screen exactly as the app finds src/renderer/screens/*.
  it('registers a screen folder that no shared file names', () => {
    const screens = loadScreens();

    expect([...screens.keys()]).toEqual(['fixture-hello']);
    expect(screens.get('fixture-hello')?.title).toBe('Fixture hello');
  });

  it.each([
    ['no id', { title: 'T', mount }],
    ['an empty id', { id: '', title: 'T', mount }],
    ['no title', { id: 'x', mount }],
    ['no mount function', { id: 'x', title: 'T', mount: 'not a function' }],
    ['a start that is not a function', { id: 'x', title: 'T', mount, start: 'soon' }],
    ['an unknown header', { id: 'x', title: 'T', mount, header: 'sidebar' }],
    ['an unknown navigation item', { id: 'x', title: 'T', mount, navItem: 'Settings' }],
    ['an own page title that is not true or false', { id: 'x', title: 'T', mount, ownPageTitle: 'yes' }],
    ['nothing at all', null],
  ])('names the folder whose index.ts exports %s', (_case, module) => {
    expect(() => registerScreens({ '/src/renderer/screens/broken/index.ts': module })).toThrow(
      "Screen folder 'broken' must export id, title and mount(el, params) from its index.ts",
    );
  });

  it('refuses two folders that claim the same screen id, naming both', () => {
    const modules = {
      '/src/renderer/screens/one/index.ts': { id: 'same', title: 'One', mount },
      '/src/renderer/screens/two/index.ts': { id: 'same', title: 'Two', mount },
    };

    expect(() => registerScreens(modules)).toThrow("Screen id 'same' is registered by both 'one' and 'two'");
  });
});

describe('the header and navigation item of a screen', () => {
  const declared = { id: 'sample-steps', title: 'Sample steps', mount, header: 'wizard', navItem: 'people' } as const;

  it('accepts a header variant and a navigation item a screen declares', () => {
    const screen = registerScreens({ '/src/renderer/screens/sample-steps/index.ts': declared }).get('sample-steps');

    expect([headerOf('sample-steps', screen), navItemOf('sample-steps', screen)]).toEqual(['wizard', 'people']);
  });

  it.each([
    ['projects', 'app', undefined],
    ['project-creation', 'app', undefined],
    ['setup-check', 'project', 'settings'],
    ['settings', 'project', 'settings'],
    ['support-agent', 'project', 'help'],
    ['help', 'project', 'help'],
    ['map', 'project', 'map'],
    ['tickets', 'project', 'tickets'],
    ['prd', 'project', 'prd'],
    ['own-time', 'project', 'tickets'],
    ['agent-tab', 'project', undefined],
  ])('gives the existing screen %s the header %s and the navigation item %s when it declares none', (id, header, navItem) => {
    const screen = { id, title: 'Sample', mount };

    expect([headerOf(id, screen), navItemOf(id, screen)]).toEqual([header, navItem]);
  });
});
