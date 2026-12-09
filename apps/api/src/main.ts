import 'reflect-metadata';
import './common/crud.setup';

import { Logger } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import { buildOpenApiDocument, createApp, GLOBAL_PREFIX } from './app';

async function bootstrap() {
  const app = await createApp();

  // Swagger UI is dev-only: it exposes the whole API surface.
  if (process.env.DEV_MODE === 'true') {
    SwaggerModule.setup(`${GLOBAL_PREFIX}/docs`, app, buildOpenApiDocument(app));
  }

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  Logger.log(`API on http://localhost:${port}/${GLOBAL_PREFIX}`, 'Bootstrap');
}

bootstrap().catch((error) => {
  Logger.error('Failed to start the API', error);
  process.exit(1);
});
