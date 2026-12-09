// React Email preview (pnpm --filter @guestrole/emails dev).
import { PaymentNotCompleted } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <PaymentNotCompleted {...SAMPLE_DATA['F03']} />;
}
