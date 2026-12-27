/**
 * Step 4, Review (prototype states `review` and `review-public`): each step's answers and the PRD sections, with a way
 * back to change them, and what pressing the button will do. It reads the same facts the draft is made from, so what
 * it lists is what gets created. A public project leads the page with its warning and the tick that opens the button.
 */
import { badge, banner, button } from '../../theme/components';
import { FILE_KIND_WORDS } from './added-files';
import {
  canInvite,
  connectsPublicRepository,
  createsPublicProject,
  namesFieldShown,
  ownedByMember,
  repositoryToConnect,
  STEP_NAMES,
  type AnswerPage,
  type ProjectForm,
} from './form';
import { listedPeople } from './invitees';
import { sectionsSummary } from './sections-page';
import {
  ACCESS_BADGES,
  lostOwnerNote,
  ORGANISATION_MEANS,
  OWN_ACCOUNT_MEANS,
  PRIVATE_MEANS,
  PUBLIC_WARNING,
  publicMeans,
  READ_ACCESS_HINT,
} from './step-where';
import type { WizardContext } from './wizard';
import { answerList, el, note, tag, type Answer, type Content, type PageWords } from './view';

interface StepAnswers {
  rows: Answer[];
  /** A warning or a reminder under the answers. */
  extra: HTMLElement[];
}

function accessAnswer(ctx: WizardContext): Content {
  const { access } = ctx.form;
  switch (access.state) {
    case 'known':
      return ACCESS_BADGES[access.permission]();
    case 'checking':
      return 'Checking…';
    case 'unknown':
      return 'Not known';
    default:
      return 'Not checked yet';
  }
}

function whereAnswers(ctx: WizardContext): StepAnswers {
  const { form } = ctx;
  if (form.mode === 'connect') {
    const repository = repositoryToConnect(form.connectTo);
    return {
      rows: [
        ['Repository', repository ? `${repository.owner}/${repository.name}` : ''],
        ['Your access', accessAnswer(ctx)],
      ],
      extra: [
        ...(form.access.state === 'known' && form.access.permission === 'read' ? [el('p', 'reason m0', [READ_ACCESS_HINT])] : []),
        ...(connectsPublicRepository(form) ? [note(PUBLIC_WARNING, 'warn')] : []),
      ],
    };
  }
  const keptUnder = ownedByMember(form) ? `on GitHub, your own account. ${OWN_ACCOUNT_MEANS}` : `on GitHub. ${ORGANISATION_MEANS}`;
  const whoSees = createsPublicProject(form) ? [badge('Public', 'warn'), ' Anyone on the internet.'] : [badge('Private', 'info'), ` ${PRIVATE_MEANS}`];
  return {
    rows: [
      ['Kept under', `${form.organisation} ${keptUnder}`],
      ['Address on GitHub', `${form.organisation}/${form.repositoryName.trim()}`],
      ['Who can see it', el('span', '', whoSees)],
    ],
    extra: lostOwnerNote(form),
  };
}

/** The member's own role and subjects. */
function aboutYou({ role, domains }: ProjectForm): Content {
  const says: Content[] = [role.trim() || 'No role yet', ...domains.flatMap((domain) => [' ', tag(domain)])];
  return el('span', '', domains.length === 0 ? [...says, ', no subjects yet'] : says);
}

function invitedAnswer({ form }: WizardContext, allowed: boolean, asking: boolean): Answer {
  const names = listedPeople(form.invites) || 'Nobody yet';
  if (form.mode === 'new') return ['Will be invited', names];
  if (allowed) return ['Invited', names];
  if (asking) return ['Invited', 'Checking…'];
  return form.invites.length > 0 ? ['To ask for', names] : ['Invited', 'Nobody: inviting needs admin rights'];
}

function peopleAnswers(ctx: WizardContext): StepAnswers {
  const { form, drafts } = ctx;
  const allowed = canInvite(form);
  // While GitHub is asked for the access, nothing is said about what it allows.
  const asking = form.mode === 'connect' && form.access.state === 'checking';
  const extra: HTMLElement[] = [];
  // People are listed before the place is chosen, and the chosen one may not let the member invite.
  if (!allowed && !asking && form.invites.length > 0) {
    const why = form.access.state === 'known' ? `Inviting needs admin rights on ${form.connectTo}` : `Grillo could not check whether you may invite on ${form.connectTo}`;
    extra.push(note(`${why}, so nobody is invited. Grillo keeps the people to ask for with the project on this laptop.`, 'warn'));
  }
  const typed = drafts.invite.trim();
  if (typed !== '' && !namesFieldShown(form)) {
    const where = form.connectTo === null ? 'there' : `on ${form.connectTo}`;
    extra.push(note(`You typed ${typed} on People, but it is not listed: Grillo checks names once it knows whether you may invite ${where}.`, 'warn'));
  }
  const domain = drafts.domain.trim();
  if (domain !== '') extra.push(note(`You typed ${domain} but did not press Add subject, so it will not be saved.`, 'warn'));
  return { rows: [['You', aboutYou(form)], invitedAnswer(ctx, allowed, asking)], extra };
}

/** The first lines of the idea, and how long it is when there is more than one paragraph. */
function ideaText(text: string): Content {
  const paragraphs = text.split(/\n\s*\n/).filter((paragraph) => paragraph.trim() !== '').length;
  return el('div', '', [
    el('span', 'clamped', [text]),
    ...(paragraphs > 1 ? [el('span', 'muted', [`(${paragraphs} paragraphs)`])] : []),
  ]);
}

function ideaAnswers(ctx: WizardContext): StepAnswers {
  const { form } = ctx;
  const typed = form.ideaText.trim() !== '';
  const files = form.files.map(({ name, kind }) => `${name} (${FILE_KIND_WORDS[kind]})`);
  const others = typed ? files : files.slice(1);
  return {
    rows: [
      ['Project name', form.projectName.trim()],
      ['The idea', typed ? ideaText(form.ideaText) : (files[0] ?? '')],
      ...(others.length > 0 ? [['Files', others.join(' · ')] satisfies Answer] : []),
    ],
    extra: [],
  };
}

/** What the button at the bottom says. */
export function createLabel(form: ProjectForm): string {
  if (form.mode === 'connect') return 'Connect and start';
  return createsPublicProject(form) ? 'Create public project' : 'Create project';
}

export function reviewWords(form: ProjectForm): PageWords {
  const press = `press ${createLabel(form)}`;
  if (form.mode === 'connect') return { title: 'Does this look right?', lead: `Nothing has been created yet. Check your answers, then ${press}.` };
  return { title: 'Check and create', lead: `Nothing is created until you ${press}. Change anything that is not right.` };
}

/** How each card is called in the name of its own Change button. */
const CHANGE_WHAT: Record<AnswerPage, string> = {
  idea: 'the idea',
  people: 'the people',
  where: 'where it is kept',
  sections: 'the PRD sections',
};

export function reviewList(ctx: WizardContext, change: (page: AnswerPage) => void): HTMLElement {
  const row = (page: AnswerPage, title: string, parts: HTMLElement[]): HTMLElement => {
    const changeIt = button('Change', { small: true, disabled: ctx.busy, onClick: () => change(page) });
    changeIt.setAttribute('aria-label', `Change ${CHANGE_WHAT[page]}`);
    return el('li', '', [el('div', 'grow stack', [el('span', 'strong', [title]), ...parts]), changeIt]);
  };
  const stepRow = (page: Exclude<AnswerPage, 'sections'>, { rows, extra }: StepAnswers): HTMLElement =>
    row(page, STEP_NAMES[page], [answerList(rows), ...extra]);
  return el('ul', 'rows card review', [
    stepRow('idea', ideaAnswers(ctx)),
    stepRow('people', peopleAnswers(ctx)),
    stepRow('where', whereAnswers(ctx)),
    row('sections', 'PRD sections', [sectionsSummary(ctx.form, ctx.earlierProjects)]),
  ]);
}

const UNDERSTOOD = 'I understand this project is public';
export const TICK_FIRST = `Tick “${UNDERSTOOD}” first.`;

/** The warning that leads the review of a public project, with the tick the button waits for. */
export function publicWarning({ form, busy }: WizardContext, { onTick, makePrivate }: { onTick: () => void; makePrivate: () => void }): HTMLElement {
  const tick = el('input', '');
  tick.type = 'checkbox';
  tick.checked = form.publicUnderstood;
  tick.disabled = busy;
  tick.addEventListener('change', () => {
    form.publicUnderstood = tick.checked;
    onTick();
  });
  const band = banner({
    tone: 'warn',
    message: publicMeans(),
    actions: [button('Make it private instead', { small: true, disabled: busy, onClick: makePrivate })],
  });
  band.setAttribute('role', 'alert');
  band.querySelector('.fill')?.append(el('label', 'check', [tick, UNDERSTOOD]));
  return band;
}

/** What GitHub gets, and who hears of it. */
function creates(form: ProjectForm): string {
  const project = 'Grillo creates the project on GitHub';
  const open = createsPublicProject(form) ? ', open for anyone to read' : '';
  if (form.invites.length === 0) return `${project}${open}. Nobody is invited yet.`;
  return `${project}${open && `${open},`} and invites ${listedPeople(form.invites)}. GitHub sends ${form.invites.length === 1 ? 'them' : 'each of them'} an email.`;
}

/** What pressing the button will do, in order, for a new project. */
export function whatHappens(form: ProjectForm): HTMLElement {
  return el('div', 'note', [
    el('h4', '', [`What happens when you press ${createLabel(form)}`]),
    el('ol', 'steps', [
      el('li', '', [creates(form)]),
      el('li', '', [
        'An agent (an AI assistant) reads your idea and writes the questions that need answers, grouped into tickets (a ticket is a group of questions on one topic). It runs on your own Claude subscription.',
      ]),
      el('li', '', ['You and your team answer the questions, in a meeting or in your own time, and Grillo writes the PRD.']),
    ]),
  ]);
}
