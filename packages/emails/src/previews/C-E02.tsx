// React Email preview (pnpm --filter @guestrole/emails dev).
import { ResetPassword } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <ResetPassword {...SAMPLE_DATA['C-E02']} />;
}
