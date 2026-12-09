// React Email preview (pnpm --filter @guestrole/emails dev).
import { GiftWaiting } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <GiftWaiting {...SAMPLE_DATA.G03} />;
}
