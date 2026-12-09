// React Email preview (pnpm --filter @guestrole/emails dev).
import { ReplacementReceived } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <ReplacementReceived {...SAMPLE_DATA['P03']} />;
}
