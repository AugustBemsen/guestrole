// React Email preview (pnpm --filter @guestrole/emails dev).
import { InProduction } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <InProduction {...SAMPLE_DATA['P04']} />;
}
