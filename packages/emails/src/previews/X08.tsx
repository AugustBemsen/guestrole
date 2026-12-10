// React Email preview (pnpm --filter @guestrole/emails dev).
import { RefundConfirmed } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <RefundConfirmed {...SAMPLE_DATA['X08']} />;
}
