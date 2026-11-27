import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type ResponseObject, type SchemaObject } from '@nestjs/swagger';
import { eq } from 'drizzle-orm';
import { randomInt } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createAccount } from '../src/auth/create-account.js';
import { SessionService } from '../src/auth/session.service.js';
import { sessionCookie } from '../src/auth/session-auth.guard.js';
import type { MemberRole } from '../src/db/enums.js';
import { DRIZZLE, type Database } from '../src/db/database.tokens.js';
import { consentEvent, member } from '../src/db/schema.js';
import { createApiDocument } from '../src/swagger.js';

const current = '/v1/seniors/me/consents';
const update = '/v1/me/consents';
const history = '/v1/me/consent-events';

describe.skipIf(process.env.AUTH_MYSQL_TEST !== '1')('동의 API (MySQL)', () => {
  let app: INestApplication;
  let db: Database;
  let paths: ReturnType<typeof createApiDocument>['paths'];
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    if (process.env.DB_NAME !== 'jobdam_auth_test')
      throw new Error('Use a disposable jobdam_auth_test database');
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    db = app.get(DRIZZLE);
    paths = createApiDocument(app).paths;
  });
  afterAll(async () => {
    if (app) await app.close();
  });

  function fixture(role: MemberRole = 'SENIOR', marketing = false) {
    return db.transaction(async (tx) => {
      const phone = '010' + String(randomInt(100_000_000)).padStart(8, '0');
      const memberId = await createAccount(
        tx,
        role,
        phone,
        {
          name: '동의 테스트',
          affiliation: '동의 기관',
          email: null,
          marketing,
        },
        new Date(),
      );
      const session = await app.get(SessionService).issue(tx, memberId);
      const [row] = await tx
        .select({ joinedAt: member.createdAt })
        .from(member)
        .where(eq(member.id, memberId));
      return {
        memberId,
        cookie: sessionCookie + '=' + session,
        joinedAt: row.joinedAt.toISOString(),
      };
    });
  }
  function responseSchema(
    path: string,
    method: 'get' | 'patch',
    status: number,
  ) {
    const operation = paths[path][method]!;
    expect(operation.security).toEqual([{ cookie: [] }]);
    const response = operation.responses[status] as ResponseObject;
    return response.content!['application/json'].schema as SchemaObject;
  }
  function patch(cookie: string, body: object) {
    return http().patch(update).set('Cookie', cookie).send(body);
  }
  function events(cookie: string) {
    return http().get(history).set('Cookie', cookie);
  }

  it('가입 직후 상태, 마지막 반영 시각, 동시 동의와 철회 재시도를 검증한다', async () => {
    const account = await fixture();
    const initial = await http()
      .get(current)
      .set('Cookie', account.cookie)
      .expect(200);
    expect(initial.body).toEqual(responseSchema(current, 'get', 200).example);
    expect(
      (await patch(account.cookie, { marketing: false }).expect(200)).body
        .changedAt,
    ).toBe(account.joinedAt);
    const grant = () => patch(account.cookie, { marketing: true }).expect(200);
    const [first, duplicate] = await Promise.all([grant(), grant()]);
    expect(duplicate.body).toEqual(first.body);
    expect(first.body.consents).toEqual({ marketing: true });
    const granted = await http()
      .get(current)
      .set('Cookie', account.cookie)
      .expect(200);
    expect(granted.body.consents.marketing).toBe(true);
    const revoked = await patch(account.cookie, { marketing: false }).expect(
      200,
    );
    expect(Object.keys(revoked.body).sort()).toEqual(
      responseSchema(update, 'patch', 200).required!.toSorted(),
    );
    expect(revoked.body).toEqual({
      consents: { marketing: false },
      changedAt: expect.any(String),
    });
    expect(
      (await patch(account.cookie, { marketing: false }).expect(200)).body,
    ).toEqual(revoked.body);
    const page = (await events(account.cookie).expect(200)).body;
    expect(Object.keys(page).sort()).toEqual(
      responseSchema(history, 'get', 200).required!.toSorted(),
    );
    expect(page).toEqual({
      items: [
        {
          purpose: 'MARKETING',
          granted: false,
          version: 'marketing-v1',
          at: revoked.body.changedAt,
        },
        {
          purpose: 'MARKETING',
          granted: true,
          version: 'marketing-v1',
          at: first.body.changedAt,
        },
        {
          purpose: 'PRIVACY',
          granted: true,
          version: 'privacy-v1',
          at: expect.any(String),
        },
        {
          purpose: 'TERMS',
          granted: true,
          version: 'terms-v1',
          at: expect.any(String),
        },
      ],
      nextCursor: null,
    });
    for (const item of page.items)
      expect(new Date(item.at).toISOString()).toBe(item.at);
  });

  it.each(['ORG_STAFF', 'BUSINESS'] as const)(
    '%s 본인의 선택 동의만 수정한다',
    async (role) => {
      const { cookie } = await fixture(role, true);
      const denied = await http()
        .get(current)
        .set('Cookie', cookie)
        .expect(403);
      expect(denied.body.code).toBe('FORBIDDEN');
      const registered = (await events(cookie).expect(200)).body.items[0];
      expect(registered).toMatchObject({
        purpose: 'MARKETING',
        granted: true,
        version: 'marketing-v1',
      });
      expect(
        (await patch(cookie, { marketing: true }).expect(200)).body.changedAt,
      ).toBe(registered.at);
      await patch(cookie, { marketing: false }).expect(200);
      expect((await events(cookie)).body.items).toHaveLength(4);
    },
  );

  it('공개·중단과 같은 시각의 이력을 누락 없이 나누고 다른 회원을 격리한다', async () => {
    const owner = await fixture(),
      other = await fixture();
    const at = new Date();
    await db.insert(consentEvent).values(
      Array.from({ length: 22 }, (_, i) => ({
        memberId: owner.memberId,
        purpose: 'PUBLIC_PROFILE' as const,
        version: 'public-v1',
        granted: i % 2 === 0,
        createdAt: at,
      })),
    );
    const first = (await events(owner.cookie).expect(200)).body;
    expect(first.items).toHaveLength(20);
    expect(first.items.slice(0, 2)).toEqual(
      [false, true].map((granted) => ({
        purpose: 'PUBLIC_PROFILE',
        version: 'public-v1',
        granted,
        at: expect.any(String),
      })),
    );
    const next = (
      await events(owner.cookie).query({ cursor: first.nextCursor }).expect(200)
    ).body;
    expect(next.items).toHaveLength(4);
    expect(next.nextCursor).toBeNull();
    const all = (await events(owner.cookie).query({ limit: 100 }).expect(200))
      .body;
    expect([...first.items, ...next.items]).toEqual(all.items);
    expect((await events(other.cookie)).body.items).toHaveLength(2);
    await events(other.cookie).query({ cursor: first.nextCursor }).expect(422);
    await db
      .delete(consentEvent)
      .where(eq(consentEvent.memberId, other.memberId));
    expect((await events(other.cookie).expect(200)).body).toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it('필수 동의·입력 오류는 이력을 남기지 않고 422를 반환한다', async () => {
    const { cookie } = await fixture();
    for (const [body, field] of [
      [{ marketing: true, terms: true }, 'terms'],
      [{ privacy: false }, 'privacy'],
      [{ marketing: 'false' }, 'marketing'],
      [{}, 'marketing'],
      [{ memberId: 1, marketing: true }, 'memberId'],
    ] as const) {
      const res = await patch(cookie, body).expect(422);
      expect(res.body).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { fieldErrors: [{ field }] },
      });
    }
    for (const query of [
      { limit: '0' },
      { limit: '101' },
      { limit: '1.5' },
      { cursor: '' },
      { cursor: 'invalid' },
    ]) {
      const res = await events(cookie).query(query).expect(422);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    }
    expect((await events(cookie)).body.items).toHaveLength(2);
    expect(
      (await http().get(current).set('Cookie', cookie)).body.consents.marketing,
    ).toBe(false);
  });
  it('세 경로 모두 누락·무효 세션에 401을 반환한다', async () => {
    for (const [method, path] of [
      ['get', current],
      ['patch', update],
      ['get', history],
    ] as const) {
      for (const cookie of ['', sessionCookie + '=' + 'X'.repeat(43)]) {
        const res = await http()
          [method](path)
          .set('Cookie', cookie)
          .expect(401);
        expect(res.body.code).toBe('UNAUTHENTICATED');
        expect(Object.keys(res.body).sort()).toEqual(
          responseSchema(path, method, 401).required!.toSorted(),
        );
      }
    }
  });
});
