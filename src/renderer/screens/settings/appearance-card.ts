import type { GrilloApi } from '../../../shared/ipc';
import { element, toggle } from '../../theme/components';
import { card, type Card } from './card';
import { arePanelsSolid, choosePanels } from './solid-panels';

/** The card "Appearance": the switch for solid panels, which takes effect at once. */
export function createAppearanceCard(grillo: GrilloApi): Pick<Card, 'root'> {
  const { root } = card('Appearance');
  const problem = element('p', ['field-error']);
  problem.setAttribute('role', 'alert');
  const solid = toggle('Solid panels (no see-through effect)', { checked: arePanelsSolid(), onChange: (on) => void choose(on) });

  async function choose(on: boolean): Promise<void> {
    problem.textContent = '';
    try {
      await choosePanels(grillo, on);
    } catch (error) {
      console.warn('Grillo could not store the "Solid panels" setting.', error);
      solid.input.checked = arePanelsSolid();
      problem.textContent = 'Grillo could not save this choice. Try again.';
    }
  }

  const hint = element('p', ['hint'], [
    'Turn this on when text is hard to read on the frosted panels. It is on by itself when your system asks for more contrast.',
  ]);
  hint.id = `${root.getAttribute('aria-labelledby')}-hint`;
  solid.input.setAttribute('aria-describedby', hint.id);
  root.append(solid.root, hint, problem);
  return { root };
}
