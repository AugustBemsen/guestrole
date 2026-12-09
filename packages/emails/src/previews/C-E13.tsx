// React Email preview (pnpm --filter @guestrole/emails dev).
import { EarningsUpdate } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <EarningsUpdate {...SAMPLE_DATA['C-E13']} />;
}
