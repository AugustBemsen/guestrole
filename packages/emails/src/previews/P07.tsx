// React Email preview (pnpm --filter @guestrole/emails dev).
import { ReleaseEstimateChanged } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <ReleaseEstimateChanged {...SAMPLE_DATA.P07} />;
}
