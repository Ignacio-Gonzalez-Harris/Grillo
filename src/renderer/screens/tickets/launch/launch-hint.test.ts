// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { launchFor, launchHint } from './launch';

describe('launchHint: what starting does, in plain words', () => {
  it.each([
    ['prototype', '“Start prototype”: an agent (an AI assistant) builds a prototype of this on your laptop and writes down the outcome, with its sources. It may create files in the project folder. It uses your Claude subscription and may take a while. You can watch it and step in on its tab.'],
    ['task', '“Start task”: an agent (an AI assistant) does this task on your laptop and writes down the outcome, with its sources. It may create files in the project folder. It uses your Claude subscription and may take a while. You can watch it and step in on its tab.'],
    ['research', '“Start research”: an agent (an AI assistant) looks into this on your laptop and writes down what it finds, with its sources. It uses your Claude subscription and may take a while. You can watch it and step in on its tab.'],
  ])('a %s ticket says what its agent does, and whether it may write files', (kind, words) => {
    const launch = launchFor(kind);
    expect(launch).not.toBeNull();
    expect(launchHint(launch!).textContent).toBe(words);
  });
});
