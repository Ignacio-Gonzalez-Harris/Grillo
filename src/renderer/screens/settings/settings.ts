/**
 * The Settings page (PRD section 5; the UX redesign decision record, sections 2 and 3; prototype `screen-setup-check`,
 * states settings, settings-updates-open, settings-one-broken and stt-failed): how Grillo works on this laptop, the
 * same for every project.
 */
import './settings.css';
import { PROJECT_SCREEN } from '../../app/navigation';
import type { ShellContext } from '../../app/screens';
import { element, pageTitle } from '../../theme/components';
import { createAboutCard } from './about-card';
import { createAppearanceCard } from './appearance-card';
import { createHelpCard } from './help-card';
import { createLaptopCard } from './laptop-card';
import type { LaptopView } from './laptop-check';
import { createSpeechCard } from './speech-card';
import { createUpdatesCard } from './updates-card';

/** What "Copy details for help" copies: this laptop's facts, or that the check itself failed; null while it runs. */
function detailsForHelp(view: LaptopView): string | null {
  if (view.phase === 'checking') return null;
  return view.phase === 'done' ? view.details.text : `Grillo could not check this laptop: ${view.reason}`;
}

export function mountSettings(container: HTMLElement, shell: ShellContext): () => void {
  const { grillo } = shell;
  const help = createHelpCard(shell.openHelp);
  const about = createAboutCard();
  const speech = createSpeechCard(grillo);
  const updates = createUpdatesCard(grillo, { onChosen: () => speech.followChoice(), onVersion: (version) => about.setVersion(version) });
  const laptop = createLaptopCard(grillo, (view) => {
    help.setDetails(detailsForHelp(view));
    if (view.phase === 'checking') return;
    about.setSystem(view.phase === 'done' ? view.details.system : null);
    if (view.phase === 'done') about.setVersion(view.details.grilloVersion);
  });
  const appearance = createAppearanceCard(grillo);

  const title = pageTitle({
    title: 'Settings',
    back: shell.back ?? { label: '← Projects', onClick: () => shell.navigate(PROJECT_SCREEN) },
    sub: 'How Grillo works on this laptop. The same for every project.',
  });
  const columns = element('div', ['settings-cols'], [
    element('div', ['stack'], [laptop.root, updates.root, speech.root]),
    element('div', ['stack'], [appearance.root, help.root, about.root]),
  ]);
  container.replaceChildren(element('div', ['settings-page'], [title, columns]));

  return () => {
    laptop.dispose();
    updates.dispose();
    speech.dispose();
  };
}
