// React Email preview (pnpm --filter @guestrole/emails dev).
import { CastUpdate } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <CastUpdate {...SAMPLE_DATA['P05']} />;
}
