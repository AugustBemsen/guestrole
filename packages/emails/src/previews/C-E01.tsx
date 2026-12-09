// React Email preview (pnpm --filter @guestrole/emails dev).
import { VerifyEmail } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <VerifyEmail {...SAMPLE_DATA['C-E01']} />;
}
