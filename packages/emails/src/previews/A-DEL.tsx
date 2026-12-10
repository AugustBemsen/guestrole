// React Email preview (pnpm --filter @guestrole/emails dev).
import { AccountDeletionRequest } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <AccountDeletionRequest {...SAMPLE_DATA['A-DEL']} />;
}
