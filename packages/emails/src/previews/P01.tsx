// React Email preview (pnpm --filter @guestrole/emails dev).
import { ReplacementRequested } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <ReplacementRequested {...SAMPLE_DATA['P01']} />;
}
