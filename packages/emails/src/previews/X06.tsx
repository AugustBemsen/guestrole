// React Email preview (pnpm --filter @guestrole/emails dev).
import { GiftProjectCancelled } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <GiftProjectCancelled {...SAMPLE_DATA['X06']} />;
}
