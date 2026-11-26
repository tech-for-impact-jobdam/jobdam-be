import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule, ObserveInstrument } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
  });
  // Express walks the forwarding chain only through the configured proxies.
  if (process.env.AUTH_TRUSTED_PROXIES) {
    app.set(
      'trust proxy',
      process.env.AUTH_TRUSTED_PROXIES.split(',').map((cidr) => cidr.trim()),
    );
  }
  // Run onApplicationShutdown (e.g. closing the MySQL pool) on SIGTERM/SIGINT,
  // such as `docker stop` on Dev, not only on app.close().
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 4000, '0.0.0.0');
}
await bootstrap();
