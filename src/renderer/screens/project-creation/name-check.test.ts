import { describe, expect, it } from 'vitest';
import type { Store } from '../../../main/store/store';
import { StoreError } from '../../../shared/store';
import { checkPlace } from './name-check';

/** GitHub with only these made-up places on it; `silent` ones give no usable answer. */
function githubWith(taken: string[], silent: string[] = []): Store {
  return {
    viewerPermission: async (place: string) => {
      if (silent.includes(place)) throw new Error('GitHub did not answer');
      if (!taken.includes(place)) throw new StoreError('not-found', `No repository ${place}`);
      return 'read';
    },
  } as unknown as Store;
}

const LONGEST_NAME = 'a'.repeat(100);

describe('the folder name suggested beside a taken one', () => {
  it.each([
    ['the first free number', 'clinic-app', ['clinic-app', 'clinic-app-2', 'clinic-app-3'], [], 'clinic-app-4'],
    ['a name no longer than GitHub takes', LONGEST_NAME, [LONGEST_NAME], [], `${'a'.repeat(98)}-2`],
    ['none, when GitHub stops answering', 'clinic-app', ['clinic-app'], ['example-org/clinic-app-2'], null],
  ])('is %s', async (_case, name, taken, silent, suggestion) => {
    const store = githubWith(taken.map((folder) => `example-org/${folder}`), silent);

    expect(await checkPlace(store, { owner: 'example-org', name })).toEqual({ place: `example-org/${name}`, state: 'taken', suggestion });
  });
});
