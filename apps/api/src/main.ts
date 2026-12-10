import './config/check-env';
import 'reflect-metadata';
import './common/crud.setup';

import { Logger } from '@nestjs/common';
import { createApp, GLOBAL_PREFIX } from './app';

async function bootstrap() {
  const app = await createApp();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  Logger.log(`API on http://localhost:${port}/${GLOBAL_PREFIX}`, 'Bootstrap');
}

bootstrap().catch((error) => {
  Logger.error('Failed to start the API', error);
  process.exit(1);
});
