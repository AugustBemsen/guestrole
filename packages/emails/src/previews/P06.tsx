// React Email preview (pnpm --filter @guestrole/emails dev).
import { PersonalUpdate } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <PersonalUpdate {...SAMPLE_DATA['P06']} />;
}
