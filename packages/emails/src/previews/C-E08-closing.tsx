// React Email preview (pnpm --filter @guestrole/emails dev).
import { CastingClosedOrClosing } from '../templates/creator.js';

export default function Preview() {
  return (
    <CastingClosedOrClosing
      kind="closing"
      project="The Midnight Heist"
      closesAt="Fri 18 Dec, 18:00 UTC"
      spotsSold={7}
      totalSpots={10}
      projectUrl="https://guestrole.test/studio/projects/p1"
    />
  );
}
