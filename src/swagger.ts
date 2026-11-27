import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OperationObject,
} from '@nestjs/swagger';

export function createApiDocument(app: INestApplication, sharedDev = false) {
  const builder = new DocumentBuilder().setTitle('JOB담 API').setVersion('1');
  if (sharedDev) {
    builder
      .addApiKey(
        {
          type: 'apiKey',
          in: 'header',
          name: 'X-Dev-Api-Key',
          description: '공용 dev API 키를 입력하세요.',
        },
        'devApiKey',
      )
      .addSecurityRequirements('devApiKey');
  }
  builder.addCookieAuth('__Host-jobdam_session', {
    type: 'apiKey',
    description:
      'FE 서버가 로그인 응답의 sessionId로 설정하는 쿠키입니다. 직접 호출 시 curl의 -b 옵션으로 전달할 수 있습니다.',
  });
  builder.addCookieAuth(
    '__Host-jobdam_signup',
    {
      type: 'apiKey',
      description:
        '번호 확인 응답의 signupToken을 담는 가입 전용 쿠키입니다. 직접 호출 시 curl의 -b 옵션으로 전달하세요.',
    },
    'signupCookie',
  );
  const document = SwaggerModule.createDocument(app, builder.build(), {
    onlyIncludeDecoratedEndpoints: true,
  });
  if (sharedDev) {
    // An operation's security replaces the document default. Require the edge
    // key alongside each of its existing login alternatives, even for security: [].
    for (const path of Object.values(document.paths)) {
      for (const operation of Object.values(path) as OperationObject[]) {
        if (!operation?.responses) continue;
        operation.responses['401'] ??= {
          description: 'dev API 키가 없거나 올바르지 않습니다.',
        };
        if (operation.security) {
          const alternatives = operation.security.length
            ? operation.security
            : [{}];
          operation.security = alternatives.map((auth) => ({
            ...auth,
            devApiKey: [],
          }));
        }
      }
    }
  }
  return document;
}

export function setupSwagger(app: INestApplication, sharedDev: boolean) {
  SwaggerModule.setup('docs', app, () => createApiDocument(app, sharedDev), {
    swaggerOptions: { persistAuthorization: false, validatorUrl: null },
  });
}
