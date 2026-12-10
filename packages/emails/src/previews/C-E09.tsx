// React Email preview (pnpm --filter @guestrole/emails dev).
import { ProductionReminder } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <ProductionReminder {...SAMPLE_DATA['C-E09']} />;
}
