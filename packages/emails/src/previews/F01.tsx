// React Email preview (pnpm --filter @guestrole/emails dev).
import { CastConfirmed } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <CastConfirmed {...SAMPLE_DATA['F01']} />;
}
