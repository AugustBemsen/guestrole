// React Email preview (pnpm --filter @guestrole/emails dev).
import { RefundIssue } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <RefundIssue {...SAMPLE_DATA.X09} />;
}
