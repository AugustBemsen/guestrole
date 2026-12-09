// React Email preview (pnpm --filter @guestrole/emails dev).
import { ProjectCancelledCreator } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <ProjectCancelledCreator {...SAMPLE_DATA['C-E12']} />;
}
