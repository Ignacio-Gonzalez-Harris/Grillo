import { describe, expect, it } from 'vitest';
import { StoreError } from '../../../shared/store';
import { saveFailureWords } from './save-failure';

// The refusals in the words the real gh and git print, as the store passes them on; made-up repository names only.
const REPO = 'example-org/sample-project-1';

describe('what the form says when an answer was not saved', () => {
  it.each([
    ['git cannot resolve GitHub', new StoreError('backend', `git fetch failed in /made-up/${REPO}: fatal: unable to access 'https://github.com/${REPO}.git/': Could not resolve host: github.com`), 'Grillo could not reach GitHub'],
    ['gh cannot connect', new StoreError('backend', `gh issue comment 4 --repo ${REPO} failed: error connecting to api.github.com`), 'Grillo could not reach GitHub'],
    ['gh is signed out', new StoreError('backend', 'The GitHub CLI (gh) is not signed in: run gh auth login'), 'GitHub is signed out on this laptop.'],
    ['gh api refuses with (HTTP 403)', new StoreError('backend', `gh api repos/${REPO}/issues/4/comments failed: Resource not accessible by integration (HTTP 403)`), 'GitHub refused the save'],
    ['gh refuses with HTTP 403:', new StoreError('backend', `gh issue comment 4 failed: HTTP 403: Must have push access to repository`), 'GitHub refused the save'],
    ['git push is denied', new StoreError('backend', `Saving to ${REPO} failed: remote: Permission to ${REPO}.git denied to sample-user.`), 'GitHub refused the save'],
    ['the store forbids it', new StoreError('forbidden', 'Sample refusal'), 'GitHub refused the save'],
    ['the project is archived', new StoreError('read-only', `${REPO} is archived`), 'This project is archived on GitHub'],
    ['others saved first', new StoreError('conflict', `Others kept saving to ${REPO} first; try again`), 'Others saved to this project at the same moment.'],
  ])('when %s, says so and keeps the refusal for Technical details', (_case, error, start) => {
    const words = saveFailureWords(error, true);

    expect(words.advice.startsWith(start)).toBe(true);
    expect(words.advice).toContain('kept on this laptop');
    expect(words.technical).toBe(error.message);
  });

  it.each([
    ['an unknown refusal', new StoreError('backend', 'gh: Sample unknown failure')],
    ['something that is no error', 'Sample text'],
    ['nothing at all', null],
  ])('names no cause it cannot see for %s, and only says to try again', (_case, error) => {
    expect(saveFailureWords(error, true).advice).toBe(
      'Your answer is still in the box and is kept on this laptop, so nothing is lost if you leave. Try again in a moment.',
    );
  });

  it('never says the answer is kept on this laptop when it could not be kept there', () => {
    const { advice } = saveFailureWords(new StoreError('backend', 'error connecting to api.github.com'), false);

    expect(advice).not.toContain('kept on this laptop');
    expect(advice).toContain('stay on this page until it is saved');
  });
});
