import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';

export const GLOBAL_PREFIX = 'api';

/**
 * Builds the app without listening, so main.ts and tests share one setup.
 * rawBody: true keeps req.rawBody for Stripe webhook signature checks.
 */
export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    bufferLogs: false,
  });
  app.enableShutdownHooks();
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cookieParser());
  // Real client IPs behind the load balancer, for rate limits.
  app.set('trust proxy', 1);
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
