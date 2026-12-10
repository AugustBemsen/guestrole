// React Email preview (pnpm --filter @guestrole/emails dev).
import { FileRejected } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <FileRejected {...SAMPLE_DATA['F08']} />;
}
