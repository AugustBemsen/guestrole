// React Email preview (pnpm --filter @guestrole/emails dev).
import { GiftReady } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <GiftReady {...SAMPLE_DATA.G01} />;
}
