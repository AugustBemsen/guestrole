// React Email preview (pnpm --filter @guestrole/emails dev).
import { ReplacementReminder } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <ReplacementReminder {...SAMPLE_DATA['P02']} />;
}
