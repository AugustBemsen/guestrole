// React Email preview (pnpm --filter @guestrole/emails dev).
import { AdminAlert } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <AdminAlert {...SAMPLE_DATA['A-ALERT']} />;
}
