// React Email preview (pnpm --filter @guestrole/emails dev).
import { GiftClaimed } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <GiftClaimed {...SAMPLE_DATA.G02} />;
}
