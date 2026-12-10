// React Email preview (pnpm --filter @guestrole/emails dev).
import { GiftVerifyEmail } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <GiftVerifyEmail {...SAMPLE_DATA.G06} />;
}
