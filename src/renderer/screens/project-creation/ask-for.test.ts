import { describe, expect, it } from 'vitest';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import { createGrilloApi } from '../../../preload/bridge';
import { PEOPLE_TO_ASK_FOR_KEY, readPeopleToAskFor, savePeopleToAskFor } from './ask-for';

// Made-up people and projects only.
function laptop() {
  const fake = createFakeIpc();
  const settings = createMemorySettings();
  registerStoreIpc(createMainIpc(fake.main, () => [fake.window]), createMemoryStore(), settings);
  return { settings, grillo: createGrilloApi(fake.renderer) };
}

describe('the people to ask for, kept per project in the settings file', () => {
  it('keeps one project\'s people beside every other project\'s, and replaces only that project\'s', async () => {
    const { settings, grillo } = laptop();
    await savePeopleToAskFor(grillo, 'example-org/team-code', [{ login: 'ben-example', name: 'Ben Example' }]);
    await savePeopleToAskFor(grillo, 'example-org/team-docs', [{ login: 'raj-example', name: null }]);
    await savePeopleToAskFor(grillo, 'example-org/team-code', [{ login: 'carla-example', name: 'Carla Example' }]);

    expect(settings.get(PEOPLE_TO_ASK_FOR_KEY, null)).toEqual({
      'example-org/team-docs': [{ login: 'raj-example', name: null }],
      'example-org/team-code': [{ login: 'carla-example', name: 'Carla Example' }],
    });
    expect(await readPeopleToAskFor(grillo)).toEqual(settings.get(PEOPLE_TO_ASK_FOR_KEY, null));
  });

  it.each([
    ['nothing', null, {}],
    ['a list instead of projects', [{ login: 'ben-example', name: null }], {}],
    ['a text', 'ben-example', {}],
    [
      'malformed rows and a project that is not a list',
      { 'example-org/team-code': [{ login: 'ben-example', name: 'Ben Example' }, { login: '' }, null, { login: 'carla-example', name: 7 }], 'example-org/team-docs': 'raj-example' },
      { 'example-org/team-code': [{ login: 'ben-example', name: 'Ben Example' }] },
    ],
  ])('reads %s in the file as what it can use, and never fails', async (_case, stored, read) => {
    const { settings, grillo } = laptop();
    settings.set(PEOPLE_TO_ASK_FOR_KEY, stored);
    expect(await readPeopleToAskFor(grillo)).toEqual(read);
  });

  it('never lets a key of the file change what the read object is', async () => {
    const { settings, grillo } = laptop();
    settings.set(PEOPLE_TO_ASK_FOR_KEY, JSON.parse('{"__proto__": [{"login": "ben-example", "name": null}]}') as never);
    const read = await readPeopleToAskFor(grillo);
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype);
    expect(Object.keys(read)).toEqual(['__proto__']);
  });
});
