// React Email preview (pnpm --filter @guestrole/emails dev).
import { GiftExpired } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <GiftExpired {...SAMPLE_DATA.G05} />;
}
