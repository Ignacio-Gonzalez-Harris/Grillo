/**
 * The window's header (prototype screen-shell-kit, states shell-project and shell-variants): logo, "Grillo", the
 * project button with its one pill, a spacer, "N need you", the update pill, the member's name, Help and Settings; or the slim header of the New
 * project steps. The elements are built once and only shown or hidden, so keyboard focus stays on a header button
 * when the screen under it changes. Every text that comes from GitHub or a screen is written as text, never markup,
 * and cut to a fixed length.
 */
import logoUrl from '../assets/grillo-logo.png';
import { badge, button, type BadgeTone } from '../theme/components';
import type { MemberFacts, Visibility } from './header-facts';
import type { HeaderVariant, NavItem } from './screens';

/** The longest name the header shows in full; a longer one is cut, so it can never push Help and Settings away. */
export const MAX_HEADER_TEXT = 80;

const ELLIPSIS = '…';
const CARET = '▾';

/** The fixed words of each visibility, and the tone that supports them. */
const VISIBILITY_PILLS: Record<Visibility, [words: string, tone?: BadgeTone]> = {
  private: ['Private', 'info'],
  public: ['Public · anyone can read it', 'warn'],
  closed: ['Closed · read-only'],
};

export function limitText(text: string): string {
  const characters = [...text];
  return characters.length <= MAX_HEADER_TEXT ? text : `${characters.slice(0, MAX_HEADER_TEXT - 1).join('')}${ELLIPSIS}`;
}

export interface HeaderView {
  variant: HeaderVariant;
  /** The project the `project` header names: its name (or `<owner>/<repo>`) and its visibility, when known. */
  project: { name: string; visibility: Visibility | null } | null;
  member: MemberFacts | null;
  /** The navigation item of the open screen: Help or Settings is marked current for its own. */
  current: NavItem | undefined;
  /** The `wizard` header's words and Close; no Close while `onClose` is null. */
  wizard: { title: string; step?: string; onClose: (() => void) | null } | null;
}

export interface HeaderHandlers {
  openProjects(): void;
  openHelp(): void;
  openSettings(): void;
}

export interface Header {
  el: HTMLElement;
  render(view: HeaderView): void;
  /** Marks Help as open while its panel shows. */
  setHelpOpen(open: boolean): void;
}

function span(className: string, text = ''): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

function markCurrent(el: HTMLElement, current: boolean): void {
  if (current) el.setAttribute('aria-current', 'page');
  else el.removeAttribute('aria-current');
}

/** A part the header places but does not draw: told whether its place shows, it decides whether it shows itself. */
export interface HeaderPart {
  el: HTMLElement;
  setPlaceShown(shown: boolean): void;
}

/** Placed by a header that has no "N need you": never shows. */
function emptyPart(): HeaderPart {
  const el = span('needs-you');
  el.hidden = true;
  return { el, setPlaceShown: () => undefined };
}

/**
 * `needsYou` is "N need you" (`needs-you.ts`), placed after the spacer, and `updatePill` the update pill
 * (`update-pill.ts`), placed after it. Their places show under the full headers only, never in the first-run or the
 * slim header, and each hides itself while it has nothing to say.
 */
export function createHeader(handlers: HeaderHandlers, needsYou: HeaderPart = emptyPart(), updatePill: HeaderPart = emptyPart()): Header {
  const logo = document.createElement('img');
  logo.className = 'logo';
  logo.src = logoUrl;
  logo.alt = '';

  const wizardTitle = span('wizard-title');
  const wizardStep = span('wizard-step');
  const appName = span('app-name', 'Grillo');

  const projectName = span('project-name');
  const caret = span('caret', CARET);
  caret.setAttribute('aria-hidden', 'true');
  let pill: HTMLElement | undefined;
  const switcher = document.createElement('button');
  switcher.type = 'button';
  switcher.className = 'project-switcher';
  switcher.title = 'Switch project, see invitations or start a new project';
  switcher.append(projectName, caret);
  switcher.addEventListener('click', () => handlers.openProjects());
  const projectHost = span('popover-host start');
  projectHost.append(switcher);

  const spacer = span('spacer');
  let closeWizard: () => void = () => undefined;
  const close = button('Close', { small: true, onClick: () => closeWizard() });
  const person = span('person');
  const help = button('Help', { small: true, quiet: true, onClick: () => handlers.openHelp() });
  help.setAttribute('aria-expanded', 'false');
  const settings = button('Settings', { small: true, quiet: true, onClick: () => handlers.openSettings() });

  const el = document.createElement('header');
  el.className = 'app-header';
  el.append(logo, wizardTitle, wizardStep, appName, projectHost, spacer, close, needsYou.el, updatePill.el, person, help, settings);

  function showPill(visibility: Visibility | null): void {
    pill?.remove();
    pill = visibility === null ? undefined : badge(...VISIBILITY_PILLS[visibility]);
    if (pill) switcher.insertBefore(pill, caret);
  }

  return {
    el,
    setHelpOpen: (open) => help.setAttribute('aria-expanded', String(open)),
    render({ variant, project, member, current, wizard }) {
      const slim = variant === 'wizard' && wizard !== null;
      const full = variant === 'app' || variant === 'project';
      el.classList.toggle('slim', slim);

      wizardTitle.hidden = !slim;
      wizardStep.hidden = !slim || wizard.step === undefined;
      close.hidden = !slim || wizard.onClose === null;
      if (slim) {
        wizardTitle.textContent = limitText(wizard.title);
        wizardStep.textContent = limitText(wizard.step ?? '');
        closeWizard = wizard.onClose ?? (() => undefined);
      }

      appName.hidden = slim;
      projectHost.hidden = variant !== 'project' || project === null;
      if (project !== null) {
        projectName.textContent = limitText(project.name);
        showPill(project.visibility);
      }

      spacer.hidden = !slim && !full;
      person.hidden = !full || member === null;
      if (member !== null) {
        person.textContent = limitText(member.name);
        person.title = `GitHub name: ${limitText(member.login)}`;
      }
      needsYou.setPlaceShown(full);
      updatePill.setPlaceShown(full);
      help.hidden = !full;
      settings.hidden = !full;
      markCurrent(help, current === 'help');
      markCurrent(settings, current === 'settings');
    },
  };
}
