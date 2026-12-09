// React Email preview (pnpm --filter @guestrole/emails dev).
import { CastingClosedOrClosing } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <CastingClosedOrClosing {...SAMPLE_DATA['C-E08']} />;
}
