// React Email preview (pnpm --filter @guestrole/emails dev).
import { RefundInitiated } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <RefundInitiated {...SAMPLE_DATA['X07']} />;
}
