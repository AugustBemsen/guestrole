import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { JsonDepthInterceptor } from './common/json-depth.interceptor';
import { SafeLogger } from './common/safe-logger';

export const GLOBAL_PREFIX = 'api';

/**
 * Builds the app without listening, so main.ts and tests share one setup.
 * rawBody: true keeps req.rawBody for Stripe webhook signature checks.
 */
export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    bufferLogs: false,
    // Every log line goes through redactForLogs: no emails, object keys or tokens (GR-34).
    logger: new SafeLogger(),
  });
  app.enableShutdownHooks();
  // GR-34: the API serves JSON only, so the strictest policy fits: nothing may load, nothing may frame it.
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'none'"],
        },
      },
      strictTransportSecurity: { maxAge: 365 * 24 * 3600, includeSubDomains: true },
      referrerPolicy: { policy: 'strict-origin' },
      frameguard: { action: 'deny' },
    }),
  );
  app.use(cookieParser());
  // Real client IPs behind the load balancer, for rate limits.
  app.set('trust proxy', 1);
  app.enableCors({
    origin: (process.env.WEB_ORIGINS ?? 'http://localhost:5173').split(','),
    credentials: true,
  });
  app.setGlobalPrefix(GLOBAL_PREFIX);
  // Before the ValidationPipe: a deeply nested body would overflow class-transformer (GR-54).
  app.useGlobalInterceptors(new JsonDepthInterceptor());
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
