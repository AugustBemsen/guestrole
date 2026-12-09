// React Email preview (pnpm --filter @guestrole/emails dev).
import { ProjectReleasedCreator } from '../templates/creator.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <ProjectReleasedCreator {...SAMPLE_DATA['C-E10']} />;
}
