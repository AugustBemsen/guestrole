// React Email preview (pnpm --filter @guestrole/emails dev).
import { ProjectCancelled } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <ProjectCancelled {...SAMPLE_DATA['X05']} />;
}
