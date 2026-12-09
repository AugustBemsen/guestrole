// React Email preview (pnpm --filter @guestrole/emails dev).
import { IssueReceived } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <IssueReceived {...SAMPLE_DATA.X03} />;
}
