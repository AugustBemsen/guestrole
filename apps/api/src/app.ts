import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { normalizeCrudOpenApi, operationIdFactory } from './common/openapi';

export const GLOBAL_PREFIX = 'api';

/**
 * Builds the app without listening, so main.ts, tests and the OpenAPI export
 * share one setup. rawBody: true keeps req.rawBody for Stripe webhook
 * signature checks.
 */
export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    bufferLogs: false,
  });
  app.enableShutdownHooks();
  app.use(helmet({ contentSecurityPolicy: false }));
  app.enableCors({
    origin: (process.env.WEB_ORIGINS ?? 'http://localhost:5173').split(','),
    credentials: true,
  });
  app.setGlobalPrefix(GLOBAL_PREFIX);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  return app;
}

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('GuestRole API')
    .setDescription('GuestRole REST API')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  return normalizeCrudOpenApi(SwaggerModule.createDocument(app, config, { operationIdFactory }));
}
