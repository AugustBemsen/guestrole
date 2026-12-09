// React Email preview (pnpm --filter @guestrole/emails dev).
import { StripeActionRequired } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <StripeActionRequired {...SAMPLE_DATA['C-E05']} />;
}
