import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule, ObserveInstrument } from './app.module.js';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter.js';
import { loadEnv } from './config/env.js';
import { storageDevProxy } from './infra/storage/dev-proxy.js';

async function bootstrap() {
  const env = loadEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
    rawBody: true, // webhook signatures are computed over the exact bytes (docs/12 §17.3)
  });

  app.set('trust proxy', 1); // behind Nginx/Cloudflare: req.ip = real client IP
  // Dev on a real phone: uploads/downloads go through the API port to the local S3 (loadEnv refuses "lan" outside dev/test).
  if (env.S3_PUBLIC_ENDPOINT === 'lan' && env.S3_ENDPOINT) {
    app.use(storageDevProxy(env.S3_ENDPOINT, [env.S3_BUCKET_PRIVATE, env.S3_BUCKET_PUBLIC]));
  }
  app.use(helmet());
  app.enableCors({ origin: env.CORS_ORIGINS, credentials: true });
  app.setGlobalPrefix('api/v1', { exclude: ['health/live', 'health/ready', 'invite/:slug'] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  await app.listen(env.PORT);
}
await bootstrap();
