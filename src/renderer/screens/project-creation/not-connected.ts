/** What takes the place of a step that needs GitHub while GitHub is not connected (prototype state `signed-out`). */
import type { IdentityFailure } from '../../../shared/tools';
import { button, errorCard } from '../../theme/components';
import { NOT_CONNECTED_DETAILS } from '../projects/page';

export function notConnectedCard(reason: IdentityFailure, busy: boolean, openSettings: () => void): HTMLElement {
  return errorCard({
    happened: 'GitHub is not connected',
    advice:
      'Your projects are kept on GitHub, so Grillo cannot create this one until GitHub is connected again. Open Settings to see what is not connected. Your answers are kept, and you come back to this step afterwards.',
    recovery: button('Open Settings', { variant: 'primary', disabled: busy, onClick: openSettings }),
    technicalDetails: NOT_CONNECTED_DETAILS[reason],
  });
}
