import { NestFactory } from '@nestjs/core';
import { AppModule, ObserveInstrument } from './app.module.js';
import { setupLocalSwagger } from './swagger.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });
  const localDocs =
    process.env.npm_lifecycle_event === 'start:dev' &&
    process.env.NODE_ENV !== 'production';
  if (localDocs) {
    setupLocalSwagger(app);
  }
  await app.listen(
    process.env.PORT ?? 4000,
    localDocs ? '127.0.0.1' : '0.0.0.0',
  );
}
await bootstrap();
