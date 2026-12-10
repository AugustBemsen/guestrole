// React Email preview (pnpm --filter @guestrole/emails dev).
import { MaterialsUpdated } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <MaterialsUpdated {...SAMPLE_DATA['C-E07']} />;
}
