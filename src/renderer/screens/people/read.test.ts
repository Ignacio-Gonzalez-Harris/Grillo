import { describe, expect, it } from 'vitest';
import type { Store } from '../../../main/store/store';
import { StoreError } from '../../../shared/store';
import { readWaitingMembers } from './read';

// Made-up projects and accounts only.
const PROJECT = 'example-org/sample-project-1';
const URL = 'https://github.com/example-org/sample-project-1/pull/3';
const answering = (answer: () => Promise<unknown>) => ({ listWaitingSaves: answer }) as unknown as Store;

describe('the people whose line waits for approval', () => {
  it('reads them from the saves that add a member, and from nothing else', async () => {
    const saves = [
      { project: PROJECT, url: URL, title: 'grillo: add member raj-p' },
      { project: PROJECT, url: URL, title: 'grillo: update member ada-example' },
      { project: PROJECT, url: URL, title: 'grillo: add member mei-t\ngrillo: add member cleo' },
      { project: PROJECT, url: URL, title: 'grillo: add member [ben]' },
      { project: PROJECT, url: URL, title: 'grillo: add member dana-o:admin' },
      { project: PROJECT, url: URL, title: 'grillo: add member #4' },
      { project: PROJECT, url: URL, title: 'grillo: add member a=b' },
      { project: PROJECT, url: URL, title: 'grillo: add member ' },
      { project: PROJECT, url: URL, title: null },
      { project: PROJECT, url: URL },
      null,
      'grillo: add member cleo',
      { project: PROJECT, url: URL, title: 'grillo: add member Carla-L' },
      { project: PROJECT, url: URL, title: 'grillo: add member ben_example' },
      { project: PROJECT, url: URL, title: 'grillo: add member _ben' },
      { project: PROJECT, url: URL, title: 'grillo: add member ben__x' },
    ];
    expect(await readWaitingMembers(answering(async () => saves), PROJECT)).toEqual(['raj-p', 'Carla-L', 'ben_example']);
  });

  it('reads every member a pull request adds when the store names them, each once, and only GitHub names', async () => {
    const saves = [
      { project: PROJECT, url: URL, title: 'grillo: update member ada-example', addsMembers: ['raj-p', 'mei-t', null, 42, '', 'ben\nx', 'dana:o', '[cleo]', 'a=b', '#4', 'raj-p'] },
      { project: PROJECT, url: URL, title: 'grillo: add member carla-l', addsMembers: ['carla-l', 'zoe-x', 'cy_example', '_cy', 'cy_'] },
      { project: PROJECT, url: URL, title: 'grillo: add member noor-a', addsMembers: null },
      { project: PROJECT, url: URL, title: 'grillo: add source S1', addsMembers: 'raj-p' },
      { project: PROJECT, url: URL, title: 'grillo: add source S2', addsMembers: [] },
    ];
    expect(await readWaitingMembers(answering(async () => saves), PROJECT)).toEqual(['raj-p', 'mei-t', 'carla-l', 'zoe-x', 'cy_example', 'noor-a']);
  });

  it.each([
    ['GitHub did not answer', async () => Promise.reject(new StoreError('backend', 'gh: error connecting to api.github.com'))],
    ['the answer is not a list', async () => ({ title: 'grillo: add member raj-p' })],
    ['there is no answer', async () => null],
  ])('knows nothing when %s', async (_case, answer) => {
    expect(await readWaitingMembers(answering(answer), PROJECT)).toBeNull();
  });
});
