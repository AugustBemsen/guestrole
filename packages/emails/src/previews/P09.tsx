// React Email preview (pnpm --filter @guestrole/emails dev).
import { CastReleased } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <CastReleased {...SAMPLE_DATA['P09']} />;
}
