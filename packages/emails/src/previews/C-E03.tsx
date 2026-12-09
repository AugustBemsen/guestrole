// React Email preview (pnpm --filter @guestrole/emails dev).
import { AccountChanged } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <AccountChanged {...SAMPLE_DATA['C-E03']} />;
}
