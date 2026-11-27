import { Controller, Get, type INestApplication } from '@nestjs/common';
import { ApiCookieAuth, ApiIncludeEndpoint } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { createApiDocument } from '../src/swagger.js';

@Controller('api/example')
class ExampleController {
  @Get()
  @ApiIncludeEndpoint()
  getPublic() {}

  @Get('me')
  @ApiIncludeEndpoint()
  @ApiCookieAuth()
  getProfile() {}
}

describe('Swagger authentication', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ExampleController],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('requires a dev key for every shared dev call and a session for profile calls', () => {
    const spec = createApiDocument(app, true);
    const effectiveSecurity = (path: string) =>
      spec.paths[path].get!.security ?? spec.security;
    expect(spec.components?.securitySchemes).toMatchObject({
      devApiKey: { type: 'apiKey', in: 'header', name: 'X-Dev-Api-Key' },
      cookie: { type: 'apiKey', in: 'cookie', name: '__Host-jobdam_session' },
    });
    expect(effectiveSecurity('/api/example')).toEqual([{ devApiKey: [] }]);
    expect(spec.paths['/api/example'].get?.responses['401']).toBeDefined();
    expect(effectiveSecurity('/api/example/me')).toEqual([
      { cookie: [], devApiKey: [] },
    ]);
  });

  it('keeps local API calls independent of the dev key', () => {
    const spec = createApiDocument(app);
    expect(spec.components?.securitySchemes?.devApiKey).toBeUndefined();
    expect(spec.paths['/api/example/me'].get?.security).toEqual([
      { cookie: [] },
    ]);
  });
});
