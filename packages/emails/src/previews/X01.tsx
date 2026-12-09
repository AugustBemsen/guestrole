// React Email preview (pnpm --filter @guestrole/emails dev).
import { DelayOptions } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <DelayOptions {...SAMPLE_DATA.X01} />;
}
