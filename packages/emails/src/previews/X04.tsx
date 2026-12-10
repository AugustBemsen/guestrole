// React Email preview (pnpm --filter @guestrole/emails dev).
import { IssueResolved } from '../templates/fan.js';
import { SAMPLE_DATA } from '../samples.js';

export default function Preview() {
  return <IssueResolved {...SAMPLE_DATA.X04} />;
}
