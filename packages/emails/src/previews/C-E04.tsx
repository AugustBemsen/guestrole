// React Email preview (pnpm --filter @guestrole/emails dev).
import { Welcome } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <Welcome {...SAMPLE_DATA['C-E04']} />;
}
