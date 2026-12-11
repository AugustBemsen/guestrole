// React Email preview (pnpm --filter @guestrole/emails dev).
import { ReleaseEstimateConfirmed } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <ReleaseEstimateConfirmed {...SAMPLE_DATA['C-E14']} />;
}
