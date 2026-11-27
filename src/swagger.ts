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
      '로그인 응답의 sessionId를 담는 쿠키입니다. 로컬 Swagger와 개발자 키로 인증한 공용 dev Swagger에서는 번호 확인 또는 가입 성공 시 자동 설정됩니다.',
  });
  builder.addCookieAuth(
    '__Host-jobdam_signup',
    {
      type: 'apiKey',
      description:
        '번호 확인 응답의 signupToken을 담는 쿠키입니다. 로컬 Swagger와 개발자 키로 인증한 공용 dev Swagger에서는 번호 확인 후 자동 설정되므로 가입 API를 바로 실행하세요.',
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

// Swagger UI runs this plugin in the browser. Only the form is filtered;
// the OpenAPI security requirement is also used by API clients.
function signupCookieFormPlugin() {
  interface Schemes {
    size: number;
    delete(name: string): Schemes;
  }
  return {
    wrapComponents: {
      auths:
        (
          original: unknown,
          ui: {
            React: {
              createElement: (component: unknown, props: object) => unknown;
            };
          },
        ) =>
        (props: { definitions: Schemes }) => {
          const definitions = props.definitions.delete('signupCookie');
          if (!definitions.size)
            return '번호 확인 후 브라우저가 가입 쿠키를 자동으로 저장합니다.';
          return ui.React.createElement(original, { ...props, definitions });
        },
    },
  };
}

export function setupSwagger(app: INestApplication, sharedDev: boolean) {
  SwaggerModule.setup('docs', app, () => createApiDocument(app, sharedDev), {
    swaggerOptions: {
      persistAuthorization: false,
      validatorUrl: null,
      plugins: [signupCookieFormPlugin],
    },
  });
}
