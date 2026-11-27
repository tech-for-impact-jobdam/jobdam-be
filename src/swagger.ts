import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export function createApiDocument(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('JOB담 API')
    .setVersion('1')
    .build();
  return SwaggerModule.createDocument(app, config, {
    onlyIncludeDecoratedEndpoints: true,
  });
}

export function setupLocalSwagger(app: INestApplication) {
  SwaggerModule.setup('docs', app, () => createApiDocument(app));
}
