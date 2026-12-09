// React Email preview (pnpm --filter @guestrole/emails dev).
import { CastLink } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <CastLink {...SAMPLE_DATA['F-LINK']} />;
}
