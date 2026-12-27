/**
 * "+ Add material": a form over the page the member is on (prototype screen-generic-agent-tab, states add-material,
 * add-heard and name-agent; decision record for the UX redesign, sections 1 and 7). It asks what the material is,
 * the text, who it is from, when (today until changed) and how it reached the member, and a name for the agent that
 * Grillo fills in from those fields until the member edits it. "Give it to the agent" waits, with its reason under it,
 * until every source field is filled, then starts a filing agent (a generic agent with purpose `filing`) in the
 * project folder whose first message is the filing skill's command followed by the block `material.ts` writes, the
 * signed-in member added by Grillo. "I want to ask an agent for something else" turns the form into one that asks only
 * for a name and opens an agent with nothing handed in (purpose `open`, the bare command); "Back to Add material"
 * returns with every field as it was. Cancel and Escape close the form and leave the page under it as it was.
 *
 * The form is opened by the shell, with `{ project: '<owner>/<repo>' }` or with nothing for the project opened last.
 */
import './generic-agent.css';
import type { Store } from '../../../main/store/store';
import type { ProjectId } from '../../../main/store/types';
import { agentTitle, type AgentId, type AgentPurpose } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { readMember, type MemberFacts } from '../../app/header-facts';
import { noProjectLine } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import { button, element, plainButton } from '../../theme/components';
import { openModal, type OverlayHandle } from '../../theme/overlays';
import { messageOf, note } from '../own-time/view';
import { projectFolder, projectToShow } from '../prd/data';
import { agentNameFor, dayInWords, firstMessage, GENERIC_COMMAND, KIND_WORDS, MATERIAL_KINDS, type Material, type MaterialKind, waitsFor, WHO_HINT } from './material';

export const ADD_TITLE = 'Add material to this project';
export const ADD_INTRO =
  'Hand in an email, notes or something you heard. An agent (an AI assistant) files it and checks it against the answers the team already gave. It shows you every disagreement and asks before it changes anything.';
export const KIND_QUESTION = 'What is it?';
export const SOURCE_NOTE = 'Grillo records where every decision came from, so the PRD (the written plan) can show who said what and when.';
export const WHEN_LABEL = 'When?';
export const NAME_LABEL = 'Name for this agent';
export const NAME_HINT = 'Shown in the Agents row. Grillo filled it in; change it if you like.';
export const GIVE = 'Give it to the agent';
export const SOMETHING_ELSE = 'I want to ask an agent for something else';
export const ELSE_TITLE = 'Ask an agent for something else';
export const ELSE_TEXT =
  'This opens an agent (an AI assistant) with nothing handed in. You tell it in your own words what you need. It can add sources, open tickets and change recorded answers, and it asks before it changes anything.';
export const ELSE_NAME_HINT = 'Shown in the Agents row, so you can find it again.';
export const OPEN = 'Open agent';
export const BACK = '← Back to Add material';
export const CANCEL = 'Cancel';
export const NAME_FIRST = 'Give the agent a name first.';
export const NO_PROJECT = noProjectLine('to hand material to an agent');
export const FINDING_PROJECT = 'Grillo is finding the project first.';
export const STARTING = 'Starting the agent…';

/** The line that says Grillo adds who handed the material in: by name once GitHub has said who the member is. */
export function memberLine(member: MemberFacts | null): string {
  return member === null ? 'Grillo adds by itself that you handed it in.' : `Grillo adds by itself that you, ${member.name}, handed it in.`;
}

export interface AddMaterialDeps {
  grillo: GrilloApi;
  store: Store;
  /** Opens the page of the agent the form started. */
  openAgent(agentId: AgentId): void;
  /** Today, for the When field; the clock when left out. */
  now?: () => Date;
}

type Phase = { name: 'loading' } | { name: 'no-project' } | { name: 'ready'; project: ProjectId };

/** The two forms the box shows: Add material, or the name-only form that asks an agent for something else. */
type Form = 'material' | 'else';

/** Tells apart the fields of two forms opened one after the other, so every id is unique in the window. */
let formsOpened = 0;

interface Field<T extends HTMLInputElement | HTMLTextAreaElement> {
  input: T;
  /** The label's words, changed when the kind of material changes. */
  words: Text;
  hint: HTMLParagraphElement;
  root: HTMLElement;
}

/** A labelled field with its hint under it, the hint describing the field for a screen reader. */
function field<T extends HTMLInputElement | HTMLTextAreaElement>(input: T, id: string, label: string, hint: string): Field<T> {
  const words = document.createTextNode(label);
  const hintLine = element('p', ['hint'], [hint]);
  hintLine.id = `${id}-hint`;
  input.id = id;
  input.setAttribute('aria-describedby', hintLine.id);
  const labelled = element('label', ['field'], [words, input]);
  labelled.htmlFor = id;
  return { input, words, hint: hintLine, root: element('div', ['stack'], [labelled, hintLine]) };
}

function textInput(): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  return input;
}

/** Holds a button back with its reason, in words under it, or lets it go once the reason is null. */
function waitWith(control: HTMLButtonElement, reasonLine: HTMLElement, reason: string | null): void {
  control.disabled = reason !== null;
  reasonLine.hidden = reason === null;
  reasonLine.textContent = reason ?? '';
  if (reason === null) control.removeAttribute('aria-describedby');
  else control.setAttribute('aria-describedby', reasonLine.id);
}

export function openAddMaterial(params: ScreenParams, deps: AddMaterialDeps): OverlayHandle<HTMLDivElement> {
  const { grillo, store, openAgent } = deps;
  const now = deps.now ?? (() => new Date());
  formsOpened += 1;
  const formNumber = formsOpened;
  const id = (part: string): string => `add-material-${formNumber}-${part}`;

  let phase: Phase = { name: 'loading' };
  let starting = false;
  let member: MemberFacts | null = null;
  let kind: MaterialKind = 'email';
  /** True once the member typed in the name field: from then on Grillo leaves the name alone. */
  let nameEdited = false;

  // ---------- The Add material form ----------
  const addTitle = element('h3', [], [ADD_TITLE]);
  addTitle.id = id('title');
  const addIntro = element('p', [], [ADD_INTRO]);
  addIntro.id = id('intro');
  const kindInputs = MATERIAL_KINDS.map((each) => {
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = id('kind');
    input.value = each;
    input.checked = each === kind;
    input.addEventListener('change', () => {
      if (!input.checked) return;
      kind = each;
      followFields();
    });
    return input;
  });
  const kinds = element('fieldset', [], [
    element('legend', [], [KIND_QUESTION]),
    element(
      'div',
      ['choices', 'kinds'],
      kindInputs.map((input, at) => element('label', ['choice'], [input, element('span', [], [element('strong', [], [KIND_WORDS[MATERIAL_KINDS[at]].choice])])])),
    ),
  ]);
  const textArea = document.createElement('textarea');
  textArea.rows = 7;
  const text = field(textArea, id('text'), '', '');
  const who = field(textInput(), id('who'), '', WHO_HINT);
  const when = field(textInput(), id('when'), WHEN_LABEL, '');
  when.input.value = dayInWords(now());
  const how = field(textInput(), id('how'), '', '');
  const name = field(textInput(), id('name'), NAME_LABEL, NAME_HINT);
  const handedIn = element('p', ['muted'], [memberLine(null)]);
  const somethingElse = plainButton(['start', 'text-link'], [SOMETHING_ELSE], () => show('else'));
  const addCancel = button(CANCEL, { onClick: () => cancel() });
  const give = button(GIVE, { variant: 'primary', onClick: () => giveMaterial() });
  const giveReason = element('p', ['reason']);
  giveReason.id = id('give-reason');

  const status = element('div', ['status']);
  const addParts = [
    addTitle,
    addIntro,
    kinds,
    text.root,
    element('p', ['note'], [SOURCE_NOTE]),
    element('div', ['grid-2'], [who.root, when.root]),
    element('div', ['grid-2'], [how.root, name.root]),
    handedIn,
    status,
    element('div', ['actions'], [somethingElse, addCancel, give]),
    giveReason,
  ];

  // ---------- Ask an agent for something else ----------
  const elseTitle = element('h3', [], [ELSE_TITLE]);
  elseTitle.id = id('else-title');
  const elseText = element('p', [], [ELSE_TEXT]);
  elseText.id = id('else-text');
  const elseName = field(textInput(), id('else-name'), NAME_LABEL, ELSE_NAME_HINT);
  const back = plainButton(['start', 'text-link'], [BACK], () => show('material'));
  const elseCancel = button(CANCEL, { onClick: () => cancel() });
  const open = button(OPEN, { variant: 'primary', onClick: () => openBare() });
  const openReason = element('p', ['reason']);
  openReason.id = id('open-reason');
  // The status line moves between the two forms: only the one shown holds it.
  const elseParts = [elseTitle, elseText, elseName.root, status, element('div', ['actions'], [back, elseCancel, open]), openReason];

  const box = element('div', ['modal', 'wide', 'card', 'add-material-form']);

  const material = (): Material => ({ kind, text: text.input.value, who: who.input.value, when: when.input.value, how: how.input.value });

  /** Why the form's own button waits, most pressing first; null when it can be pressed. */
  function reasonFor(form: Form): string | null {
    if (starting) return STARTING;
    if (phase.name === 'loading') return FINDING_PROJECT;
    if (phase.name === 'no-project') return NO_PROJECT;
    if (form === 'else') return elseName.input.value.trim() === '' ? NAME_FIRST : null;
    return waitsFor(material()) ?? (name.input.value.trim() === '' ? NAME_FIRST : null);
  }

  /** The words of the kind chosen, and the name Grillo gives the agent until the member edits it. */
  function followFields(): void {
    const words = KIND_WORDS[kind];
    text.words.textContent = words.text;
    text.hint.textContent = words.textHint;
    who.words.textContent = words.who;
    when.hint.textContent = words.whenHint;
    how.words.textContent = words.how;
    how.hint.textContent = words.howHint;
    if (!nameEdited) name.input.value = agentNameFor(kind, who.input.value);
    refresh();
  }

  function refresh(): void {
    waitWith(give, giveReason, reasonFor('material'));
    waitWith(open, openReason, reasonFor('else'));
    const inputs = [...kindInputs, text.input, who.input, when.input, how.input, name.input, elseName.input];
    for (const control of [...inputs, somethingElse, back, addCancel, elseCancel]) control.disabled = starting;
  }

  /**
   * Puts one of the two forms in the box, named by its own heading and words; the other keeps what was typed in it.
   * The material form is the wide box, the name-only form the plain one, as in the prototype.
   */
  function place(form: Form): void {
    box.classList.toggle('wide', form === 'material');
    box.replaceChildren(...(form === 'material' ? addParts : elseParts));
    box.setAttribute('aria-labelledby', (form === 'material' ? addTitle : elseTitle).id);
    box.setAttribute('aria-describedby', (form === 'material' ? addIntro : elseText).id);
  }

  function show(form: Form): void {
    place(form);
    status.replaceChildren();
    refresh();
    (form === 'material' ? text.input : elseName.input).focus();
  }

  function cancel(): void {
    if (!starting) handle.close();
  }

  function giveMaterial(): void {
    if (reasonFor('material') !== null) return;
    void start('filing', name.input.value, firstMessage(material(), member?.login ?? null));
  }

  function openBare(): void {
    if (reasonFor('else') !== null) return;
    void start('open', elseName.input.value, GENERIC_COMMAND);
  }

  async function start(purpose: AgentPurpose, agentName: string, message: string): Promise<void> {
    if (phase.name !== 'ready') return;
    const { project } = phase;
    starting = true;
    status.replaceChildren();
    refresh();
    try {
      const folder = await projectFolder(store, project);
      const agentId = await grillo.invoke('agents:start', { kind: 'generic', folder, firstMessage: message, title: agentTitle('generic', agentName.trim()), purpose });
      if (!handle.isOpen()) return;
      handle.close();
      openAgent(agentId);
    } catch (error) {
      starting = false;
      if (!handle.isOpen()) return;
      status.replaceChildren(note(`The agent did not start: ${messageOf(error)}`, 'err'));
      refresh();
    }
  }

  who.input.addEventListener('input', followFields);
  name.input.addEventListener('input', () => {
    nameEdited = true;
    refresh();
  });
  for (const input of [text.input, when.input, how.input, elseName.input]) input.addEventListener('input', refresh);
  // Enter in a one-line field presses the form's button; in the text it starts a new line.
  const onEnter = (input: HTMLInputElement, press: () => void): void =>
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') press();
    });
  for (const input of [who.input, when.input, how.input, name.input]) onEnter(input, giveMaterial);
  onEnter(elseName.input, openBare);

  place('material');
  followFields();
  const handle = openModal(box, { onEscape: cancel, focus: text.input });

  void readMember(grillo).then((answer) => {
    member = answer;
    handedIn.textContent = memberLine(answer);
  });

  void (async () => {
    try {
      const project = await projectToShow(store, params);
      phase = project === null ? { name: 'no-project' } : { name: 'ready', project };
    } catch (error) {
      phase = { name: 'no-project' };
      if (handle.isOpen()) status.replaceChildren(note(messageOf(error), 'err'));
    }
    if (handle.isOpen()) refresh();
  })();

  return handle;
}
