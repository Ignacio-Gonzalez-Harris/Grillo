/**
 * Step 4, Review: each step's answers and the PRD sections, with a way back to change them. It reads the same facts
 * the draft is made from, so what it lists is what gets created.
 */
import { button } from '../../theme/components';
import { FILE_KIND_WORDS } from './added-files';
import { canInvite, connectsPublicRepository, ownedByMember, repositoryToConnect, STEP_NAMES, type AnswerPage } from './form';
import { structureSummary } from './step-structure';
import { ACCESS_BADGES, lostOwnerNote, PUBLIC_WARNING, READ_ACCESS_HINT } from './step-where';
import type { WizardContext } from './wizard';
import { el, note, type Content, type PageWords } from './view';

type Answer = [question: string, answer: Content];

interface StepAnswers {
  rows: Answer[];
  /** A warning or a reminder under the answers. */
  extra: HTMLElement[];
}

function answerList(rows: Answer[]): HTMLElement {
  return el(
    'dl',
    'answers',
    rows.flatMap(([question, answer]) => [el('dt', '', [question]), el('dd', '', [answer])]),
  );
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
  const own = ownedByMember(form);
  const open = own && form.visibility === 'public';
  return {
    rows: [
      ['Owner', own ? `${form.organisation} (your account)` : form.organisation],
      ['Repository', `${form.organisation}/${form.repositoryName.trim()}`],
      ['Visibility', open ? 'Public' : 'Private'],
    ],
    extra: [...lostOwnerNote(form), ...(open ? [note(PUBLIC_WARNING, 'warn')] : [])],
  };
}

function sectionsAnswers(ctx: WizardContext): StepAnswers {
  return {
    rows: [
      ['Starts from', structureSummary(ctx)],
      ['Sections', ctx.form.structure.sections.map(({ name }) => name.trim()).join(', ')],
    ],
    extra: [],
  };
}

function peopleAnswers(ctx: WizardContext): StepAnswers {
  const { form, myLogin, drafts } = ctx;
  const allowed = canInvite(form);
  // While GitHub is asked for the access, nothing is said about what it allows.
  const asking = form.mode === 'connect' && form.access.state === 'checking';
  const extra: HTMLElement[] = [];
  const login = drafts.invite.trim();
  if (allowed && login !== '') extra.push(note(`You typed ${login} but did not press Invite, so ${login} will not be invited.`, 'warn'));
  // People are listed before the place is chosen, and the chosen one may not let the member invite.
  if (!allowed && !asking && form.invites.length > 0) extra.push(note(`${form.invites.join(', ')} will not be invited: inviting needs admin rights on ${form.connectTo}.`, 'warn'));
  const domain = drafts.domain.trim();
  if (domain !== '') extra.push(note(`You typed ${domain} but did not press Add subject, so it will not be saved.`, 'warn'));
  return {
    rows: [
      ['You', myLogin ?? 'You'],
      ['Your role', form.role.trim() || 'Not set yet'],
      ['Your subjects', form.domains.join(', ') || 'None yet'],
      ['Invited', allowed ? form.invites.join(', ') || 'Nobody yet' : asking ? 'Checking…' : 'Nobody: inviting needs admin rights'],
    ],
    extra,
  };
}

function ideaAnswers(ctx: WizardContext): StepAnswers {
  const { form } = ctx;
  const typed = form.ideaText.trim() !== '';
  const files = form.files.map(({ name, kind }) => `${name} (${FILE_KIND_WORDS[kind]})`);
  const others = typed ? files : files.slice(1);
  return {
    rows: [
      ['Project name', form.projectName.trim()],
      ['The idea', typed ? el('span', 'clamped', [form.ideaText]) : (files[0] ?? '')],
      ...(others.length > 0 ? [['Files', others.join(' · ')] satisfies Answer] : []),
    ],
    extra: [],
  };
}

export function reviewWords(actionLabel: string): PageWords {
  return { title: 'Does this look right?', lead: `Nothing has been created yet. Check your answers, then press ${actionLabel}.` };
}

const PAGE_NAMES: Record<AnswerPage, string> = { ...STEP_NAMES, sections: 'PRD sections' };

export function reviewList(ctx: WizardContext, change: (page: AnswerPage) => void): HTMLElement {
  const row = (page: AnswerPage, { rows, extra }: StepAnswers): HTMLElement => {
    const changeIt = button('Change', { small: true, disabled: ctx.busy, onClick: () => change(page) });
    changeIt.setAttribute('aria-label', `Change ${PAGE_NAMES[page]}`);
    return el('li', '', [el('div', 'grow stack', [el('span', 'strong', [PAGE_NAMES[page]]), answerList(rows), ...extra]), changeIt]);
  };
  return el('ul', 'rows card review', [
    row('idea', ideaAnswers(ctx)),
    row('people', peopleAnswers(ctx)),
    row('where', whereAnswers(ctx)),
    row('sections', sectionsAnswers(ctx)),
  ]);
}
