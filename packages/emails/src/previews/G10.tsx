// React Email preview (pnpm --filter @guestrole/emails dev).
import { GiftLinkReissued } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <GiftLinkReissued {...SAMPLE_DATA.G10} />;
}
