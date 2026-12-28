import { describe, expect, it } from 'vitest';
import {
  ideaReasons,
  inviteProblem,
  matchingRepositories,
  nameProject,
  newProjectForm,
  repositoryToConnect,
  suggestedRepositoryName,
  usualOwner,
  withGitHubAnswers,
} from './form';

describe('the new-project form', () => {
  it.each([
    ['example-org/sample-repo-1', { owner: 'example-org', name: 'sample-repo-1' }],
    ['  example-org/sample.repo_2  ', { owner: 'example-org', name: 'sample.repo_2' }],
    ['ann_example/kickoff-notes', { owner: 'ann_example', name: 'kickoff-notes' }],
    ['_ann/kickoff-notes', null],
    ['ann_/kickoff-notes', null],
    ['example-org/sample-repo-1\nexample-org/other', null],
    ['[example-org/sample-repo-1]', null],
    ['example-org:sample-repo-1', null],
    ['example-org/sample-repo-1#3', null],
    ['example-org/sample=repo', null],
    ['example-org/sample-repo/extra', null],
    ['sample-repo-1', null],
    ['', null],
  ])('reads the repository to connect from %j', (typed, expected) => {
    expect(repositoryToConnect(typed)).toEqual(expected);
  });

  it.each([
    ['ben-example', null],
    ['  ben-example  ', null],
    ['Ada-Example', 'That is you'],
    ['carla-example', 'carla-example is on the list already'],
    ['ben-example\ncarla', 'is not a GitHub login'],
    ['@ben-example', 'is not a GitHub login'],
    ['ben:example', 'is not a GitHub login'],
    ['ben#1', 'is not a GitHub login'],
    ['ben=example', 'is not a GitHub login'],
    ['-ben', 'is not a GitHub login'],
    ['ben--example', 'is not a GitHub login'],
    ['b'.repeat(40), 'is not a GitHub login'],
    ['ben_example', null],
    ['mona-cat_octo', null],
    [`${'b'.repeat(31)}_example`, null],
    [`${'b'.repeat(32)}_example`, 'is not a GitHub login'],
    ['_ben', 'is not a GitHub login'],
    ['ben_', 'is not a GitHub login'],
    ['ben__example', 'is not a GitHub login'],
    ['ben_ex_ample', 'is not a GitHub login'],
    ['ben-_example', 'is not a GitHub login'],
    ['ben_ex-ample', 'is not a GitHub login'],
  ])('checks the login %j before it goes on the invite list', (login, problem) => {
    const result = inviteProblem(login, ['Carla-Example'], 'ada-example');
    if (problem === null) expect(result).toBeNull();
    else expect(result).toContain(problem);
  });

  it('suggests a repository name from the project name', () => {
    expect(suggestedRepositoryName('  Sample project 1 ')).toBe('sample-project-1');
    expect(suggestedRepositoryName('Sample: project (2)!')).toBe('sample-project-2');
  });

  it.each([
    ['a tab in it, as pasted from a spreadsheet', 'Clinic\tbooking', 'Write the name on one line, without tabs.'],
    ['101 characters', 'a'.repeat(101), 'Keep the name to 100 characters at most.'],
  ])('says why a project name cannot have %s', (_case, projectName, reason) => {
    expect(ideaReasons({ ...newProjectForm(['example-org'], null), projectName }).name).toBe(reason);
  });

  it('keeps a folder name typed by hand when the project is renamed, until that folder name is taken', () => {
    const form = { ...newProjectForm(['example-org'], null), repositoryName: 'my-own-name', repositoryNameTyped: true };

    nameProject(form, 'Sample project 1');
    expect(form.repositoryName).toBe('my-own-name');

    form.nameCheck = { place: 'example-org/my-own-name', state: 'taken', suggestion: null };
    nameProject(form, 'Sample project 2');
    expect(form.repositoryName).toBe('sample-project-2');
  });

  it.each([
    ['the last project is under one of the organisations', ['other-org', 'example-org'], 'example-org/waiting-room', 'example-org'],
    ['its owner is written in another case', ['other-org', 'Example-Org'], 'example-org/waiting-room', 'Example-Org'],
    ['its owner only starts like an organisation', ['example', 'example-org'], 'example-org/waiting-room', 'example-org'],
    ['the last project is under somebody else', ['other-org', 'example-org'], 'carla-example/waiting-room', 'other-org'],
    ['the last project is under the own account', ['other-org'], 'ada-example/waiting-room', 'other-org'],
    ['the setting names no project', ['other-org'], 'example-org', 'other-org'],
    ['there is no last project', ['other-org', 'example-org'], null, 'other-org'],
    ['there is no organisation', [], 'example-org/waiting-room', 'ada-example'],
  ])('keeps a new project where people usually do when %s', (_case, organisations, lastProject, owner) => {
    expect(usualOwner(organisations, 'ada-example', lastProject)).toBe(owner);
  });

  it.each([
    ['still on offer', ['other-org', 'example-org'], 'example-org', 'public'],
    ['gone after signing in as somebody else', ['other-org'], 'other-org', 'private'],
  ])('when GitHub is connected again, an owner %s', (_case, organisations, organisation, visibility) => {
    const form = { ...newProjectForm(['example-org'], null), visibility: 'public' as const, projectName: 'Sample project 1' };

    const again = withGitHubAnswers(form, { organisations, ownAccount: null, repositories: [] });

    expect(again).toMatchObject({ organisation, visibility, projectName: 'Sample project 1' });
  });

  const GONE = { login: 'ada-example', visibility: 'public' };
  it.each([
    ['nothing was answered', null, null, 'ada-example', 'public', null],
    ['only the organisations were', ['other-org'], null, 'ada-example', 'public', null],
    ['only the account was, and it is the same', null, 'ada-example', 'ada-example', 'public', null],
    ['only the account was, and it is another', null, 'carla-example', 'carla-example', 'private', GONE],
    ['all was, and the account is another', ['other-org'], 'carla-example', 'other-org', 'private', GONE],
  ])('takes the own account away from a member who picked it only when GitHub answered another: %s', (_case, organisations, ownAccount, organisation, visibility, lostOwner) => {
    const form = { ...newProjectForm(['example-org'], null, 'ada-example'), organisation: 'ada-example', visibility: 'public' as const, placeSettled: true, publicUnderstood: true };

    const again = withGitHubAnswers(form, { organisations, ownAccount, repositories: null });

    expect(again).toMatchObject({ organisation, visibility, lostOwner, ownAccount: ownAccount ?? 'ada-example' });
    // The tick on the review was for a public project under that account, and for no other.
    expect(again.publicUnderstood).toBe(organisation === 'ada-example');
  });

  it('has no owner when GitHub offers none any more, and takes the first one offered when none was picked yet', () => {
    const none = withGitHubAnswers(newProjectForm(['example-org'], null), { organisations: [], ownAccount: null, repositories: [] });
    expect(none).toMatchObject({ organisation: '', lostOwner: { login: 'example-org', visibility: 'private' } });

    const first = withGitHubAnswers(newProjectForm([], null), { organisations: null, ownAccount: 'ada-example', repositories: null });
    expect(first).toMatchObject({ organisation: 'ada-example', lostOwner: null });
  });

  it.each([
    ['', ['example-org/team-code', 'example-org/team-docs', 'other-org/Handbook']],
    ['  ', ['example-org/team-code', 'example-org/team-docs', 'other-org/Handbook']],
    ['team', ['example-org/team-code', 'example-org/team-docs']],
    ['TEAM-DOCS', ['example-org/team-docs']],
    ['other-org/', ['other-org/Handbook']],
    [' handbook ', ['other-org/Handbook']],
    ['nothing-like-it', []],
  ])('searching the repositories for "%s" keeps the ones whose owner/name holds it, whatever the case', (search, expected) => {
    const repositories = ['example-org/team-code', 'example-org/team-docs', 'other-org/Handbook'].map((id) => {
      const [owner, name] = id.split('/');
      return { repository: { owner, name }, permission: 'write' as const, isPublic: false };
    });

    expect(matchingRepositories(repositories, search).map(({ repository }) => `${repository.owner}/${repository.name}`)).toEqual(expected);
  });
});
