// React Email preview (pnpm --filter @guestrole/emails dev).
import { ConfirmingPayment } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <ConfirmingPayment {...SAMPLE_DATA['F02']} />;
}
