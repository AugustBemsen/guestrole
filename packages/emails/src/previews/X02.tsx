// React Email preview (pnpm --filter @guestrole/emails dev).
import { AppearanceReview } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <AppearanceReview {...SAMPLE_DATA.X02} />;
}
