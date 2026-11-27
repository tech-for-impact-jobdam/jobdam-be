import { NestFactory } from '@nestjs/core';
import { AppModule, ObserveInstrument } from './app.module.js';
import { setupSwagger } from './swagger.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });
  const localDocs =
    process.env.npm_lifecycle_event === 'start:dev' &&
    process.env.NODE_ENV !== 'production';
  const devDocs = process.env.SWAGGER_ENABLED === 'true';
  if (localDocs || devDocs) {
    setupSwagger(app, devDocs);
  }
  await app.listen(
    process.env.PORT ?? 4000,
    localDocs ? '127.0.0.1' : '0.0.0.0',
  );
}
await bootstrap();
