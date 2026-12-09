// React Email preview (pnpm --filter @guestrole/emails dev).
import { GiftReadyForCast } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <GiftReadyForCast {...SAMPLE_DATA.G07} />;
}
