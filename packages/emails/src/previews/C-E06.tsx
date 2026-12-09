// React Email preview (pnpm --filter @guestrole/emails dev).
import { CastingUpdate } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <CastingUpdate {...SAMPLE_DATA['C-E06']} />;
}
