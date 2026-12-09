// React Email preview (pnpm --filter @guestrole/emails dev).
import { ProductionDelay } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <ProductionDelay {...SAMPLE_DATA.P08} />;
}
