import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { createApiDocument } from './../src/swagger.js';
import type { ResponseObject, SchemaObject } from '@nestjs/swagger';
import { DatabaseHealth } from '../src/db/database.health.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('/api/health (GET) matches its documented success response', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/health')
      .expect(200)
      .expect({ status: 'ok', service: 'jobdam-be' });
    const operation = createApiDocument(app).paths['/api/health']?.get;
    const success = operation?.responses?.[response.status];
    expect(response.type).toBe('application/json');
    const schema =
      success &&
      'content' in success &&
      success.content?.[response.type]?.schema;
    expect(schema && 'example' in schema && schema.example).toEqual(
      response.body,
    );
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await app.close();
  });

  it('/api/health/db matches its documented success response', async () => {
    vi.spyOn(app.get(DatabaseHealth), 'check').mockResolvedValueOnce(undefined);
    const response = await request(app.getHttpServer())
      .get('/api/health/db')
      .expect(200);
    const documented = createApiDocument(app).paths['/api/health/db'].get!
      .responses[response.status] as ResponseObject;
    const schema = documented.content?.['application/json']
      .schema as SchemaObject;
    expect(response.body).toEqual(schema.example);
  });

  it('/api/health/db returns its documented 503 without a configured database', async () => {
    // DB_* are read once at boot, so clear them before creating this app.
    for (const key of [
      'DB_HOST',
      'DB_NAME',
      'DB_USER',
      'DB_PASSWORD',
      'DB_PASSWORD_FILE',
    ])
      vi.stubEnv(key, '');
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const unconfigured = moduleFixture.createNestApplication();
    await unconfigured.init();
    try {
      const response = await request(unconfigured.getHttpServer())
        .get('/api/health/db')
        .expect(503);
      expect(response.body.message).toBe('Database unavailable');
      const failure =
        createApiDocument(unconfigured).paths['/api/health/db']?.get
          ?.responses?.[response.status];
      const schema =
        failure &&
        'content' in failure &&
        failure.content?.[response.type]?.schema;
      expect(schema && 'example' in schema && schema.example).toEqual(
        response.body,
      );
    } finally {
      await unconfigured.close();
    }
  });

  it('/api/health/recommendation checks the upstream and returns a minimal result', async () => {
    vi.stubEnv('RECOMMENDATION_BASE_URL', 'http://recommendation:8000');
    vi.stubEnv('RECOMMENDATION_API_KEY', '');
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ status: 'ok', service: 'jobdam-recommendation' }),
        ),
    );
    await request(app.getHttpServer())
      .get('/api/health/recommendation')
      .expect(200)
      .expect({ status: 'ok', service: 'jobdam-be', recommendation: 'ok' });
  });

  it('/api/health/recommendation returns 503 without leaking upstream details', async () => {
    vi.stubEnv('RECOMMENDATION_BASE_URL', 'http://recommendation:8000');
    vi.stubEnv('RECOMMENDATION_API_KEY', '');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('private details')),
    );
    const response = await request(app.getHttpServer())
      .get('/api/health/recommendation')
      .expect(503);
    expect(response.text).not.toContain('private');
    expect(response.body.message).toBe('Recommendation service unavailable');
  });
});
