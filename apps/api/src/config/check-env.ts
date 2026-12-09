import { Logger } from '@nestjs/common';
import { assertProductionEnv } from './production-env';

// GR-35: imported by main.ts before anything else, because some modules read their config when they are loaded.
// A misconfigured production instance exits with every problem listed, instead of failing on the first one.
try {
  assertProductionEnv(process.env, (message) => Logger.warn(message, 'Environment'));
} catch (err) {
  Logger.error((err as Error).message, undefined, 'Environment');
  process.exit(1);
}
