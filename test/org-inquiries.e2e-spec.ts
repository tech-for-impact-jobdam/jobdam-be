import type { INestApplication } from '@nestjs/common';
import type { ResponseObject, SchemaObject } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { devLoginPhone } from '../src/auth/dev-test-phones.js';
import { digest, token } from '../src/auth/tokens.js';
import { DRIZZLE, type Database } from '../src/db/database.tokens.js';
import type { BusinessInquiryStatus, MemberRole } from '../src/db/enums.js';
import {
  businessInquiry as inquiry,
  businessProfile,
  member,
  orgStaff,
  sessions,
} from '../src/db/schema.js';
import { seedDevInquiries } from '../src/db/seed-dev-inquiries.js';
import { seedDevAccounts } from '../src/db/seed-dev-accounts.js';
import { createApiDocument } from '../src/swagger.js';

const base = '/v1/org/inquiries';
const detail = base + '/{inquiryId}';
function matches(schema: SchemaObject, value: unknown) {
  if (value === null) {
    expect(schema.nullable).toBe(true);
    return;
  }
  if (schema.type === 'object') {
    expect(Object.keys(value as object).sort()).toEqual(
      Object.keys(schema.properties ?? {}).sort(),
    );
    for (const [key, field] of Object.entries(schema.properties ?? {}))
      matches(field as SchemaObject, (value as Record<string, unknown>)[key]);
  } else if (schema.type === 'array') {
    expect(Array.isArray(value)).toBe(true);
    for (const item of value as unknown[])
      matches(schema.items as SchemaObject, item);
  } else if (schema.type === 'integer')
    expect(Number.isInteger(value)).toBe(true);
  else expect(typeof value).toBe(schema.type);
  if (schema.enum) expect(schema.enum).toContain(value);
  if (schema.format === 'date-time')
    expect(new Date(value as string).toISOString()).toBe(value);
}
describe.skipIf(process.env.ORG_INQUIRIES_MYSQL_TEST !== '1')(
  '기관 문의 (독립 MySQL)',
  () => {
    let app: INestApplication,
      db: Database,
      paths: ReturnType<typeof createApiDocument>['paths'];
    let a: string,
      b: string,
      business: string,
      staffA: typeof orgStaff.$inferSelect,
      staffB: typeof orgStaff.$inferSelect,
      companyId: number;
    const inserted: number[] = [],
      tokens: string[] = [];
    type Method = 'get' | 'patch' | 'put' | 'post';
    const call = (method: Method, path: string, cookie = a) =>
      request(app.getHttpServer())[method](path).set('Cookie', cookie);
    function documented(
      template: string,
      method: Method,
      res: request.Response,
    ) {
      const op = paths[template][method]!;
      expect(op.security).toEqual([{ cookie: [] }]);
      const response = op.responses[res.status] as ResponseObject;
      expect(response).toBeDefined();
      if (res.status === 204) {
        expect(res.text).toBe('');
        expect(response.content).toBeUndefined();
        return;
      }
      matches(
        response.content!['application/json'].schema as SchemaObject,
        res.body,
      );
    }
    async function login(role: MemberRole, slot: number) {
      const [m] = await db
        .select()
        .from(member)
        .where(eq(member.phone, devLoginPhone(role, slot)));
      const value = token();
      tokens.push(digest(value));
      await db
        .insert(sessions)
        .values({ memberId: m.id, tokenHash: digest(value) });
      return { memberId: m.id, cookie: '__Host-jobdam_session=' + value };
    }
    async function fixture(
      organizationId: number | null,
      status: BusinessInquiryStatus = 'RECEIVED',
    ) {
      const [row] = await db
        .insert(inquiry)
        .values({
          businessProfileId: companyId,
          organizationId,
          status,
          contactName: '접수 당시 이름',
          contactPhone: '00000003000',
          contactEmail: null,
          content: '상담 테스트',
          createdAt: new Date('2026-01-01T00:00:00Z'),
        })
        .$returningId();
      inserted.push(row.id);
      return base + '/' + row.id;
    }
    async function visibleRows() {
      const all = await db.select().from(inquiry);
      return all
        .filter(
          (row) =>
            row.organizationId === null ||
            row.organizationId === staffA.organizationId,
        )
        .sort(
          (l, r) =>
            r.createdAt.getTime() - l.createdAt.getTime() || r.id - l.id,
        );
    }
    beforeAll(async () => {
      if (process.env.DB_NAME !== 'jobdam_org_inquiries_qa')
        throw new Error('Use a disposable jobdam_org_inquiries_qa database');
      vi.stubEnv('JOBDAM_DEPLOY_ENV', 'local');
      app = (
        await Test.createTestingModule({ imports: [AppModule] }).compile()
      ).createNestApplication();
      await app.init();
      db = app.get(DRIZZLE);
      paths = createApiDocument(app).paths;
      await seedDevAccounts(db);
      await seedDevInquiries(db);
      const first = await login('ORG_STAFF', 0),
        second = await login('ORG_STAFF', 1),
        company = await login('BUSINESS', 0);
      a = first.cookie;
      b = second.cookie;
      business = company.cookie;
      [staffA] = await db
        .select()
        .from(orgStaff)
        .where(eq(orgStaff.memberId, first.memberId));
      [staffB] = await db
        .select()
        .from(orgStaff)
        .where(eq(orgStaff.memberId, second.memberId));
      const [profile] = await db
        .select()
        .from(businessProfile)
        .where(eq(businessProfile.memberId, company.memberId));
      companyId = profile.id;
    });
    afterAll(async () => {
      try {
        if (inserted.length)
          await db.delete(inquiry).where(inArray(inquiry.id, inserted));
        if (tokens.length)
          await db.delete(sessions).where(inArray(sessions.tokenHash, tokens));
      } finally {
        if (app) await app.close();
        vi.unstubAllEnvs();
      }
    });
    it('모든 경로의 인증·역할과 타 기관 지정 문의 범위를 검사한다', async () => {
      const other = await fixture(staffB.organizationId);
      const cases: [Method, string, string, object?][] = [
        ['get', base, base],
        ['get', other, detail],
        ['patch', other, detail, { memo: '확인' }],
        ['put', other + '/read', detail + '/read'],
        [
          'post',
          other + '/transitions',
          detail + '/transitions',
          { status: 'CLOSED' },
        ],
      ];
      for (const [method, path, template, body] of cases) {
        for (const [cookie, code] of [
          ['', 401],
          [business, 403],
          ...(path === base ? [] : [[a, 404]]),
        ] as [string, number][]) {
          const req = call(method, path, cookie);
          if (body) req.send(body);
          documented(template, method, await req.expect(code));
        }
      }
      const allowed = await call('get', other, b).expect(200);
      expect(allowed.body).toMatchObject({
        organizationId: String(staffB.organizationId),
        seniorProfileId: null,
        status: 'RECEIVED',
        memo: null,
        readAt: null,
      });
      await call('get', base + '/no-id').expect(404);
    });
    it('필터 전 집계와 두 종료 상태의 커서 페이지를 같은 DB 행으로 대조한다', async () => {
      for (const status of [
        'COMPLETED',
        'RECEIVED',
        'CLOSED',
        'IN_PROGRESS',
        'COMPLETED',
        'CLOSED',
      ] as const)
        await fixture(staffA.organizationId, status);
      await fixture(null, 'CLOSED');
      await fixture(staffB.organizationId, 'COMPLETED');
      const rows = await visibleRows();
      const tally = (status: BusinessInquiryStatus) =>
        rows.filter((row) => row.status === status).length;
      const counts = {
        total: rows.length,
        received: tally('RECEIVED'),
        inProgress: tally('IN_PROGRESS'),
        completed: tally('COMPLETED'),
        closed: tally('CLOSED'),
      };
      const all = await call('get', base).expect(200);
      documented(base, 'get', all);
      expect(all.body.items).toHaveLength(10);
      expect(all.body.counts).toEqual(counts);
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const req = call('get', base).query({ status: 'DONE', limit: 2 });
        if (cursor) req.query({ cursor });
        const res = await req.expect(200);
        documented(base, 'get', res);
        expect(res.body.counts).toEqual(counts);
        for (const item of res.body.items) {
          expect(['CLOSED', 'COMPLETED']).toContain(item.status);
          expect(
            (await call('get', base + '/' + item.id).expect(200)).body.status,
          ).toBe(item.status);
          expect(seen).not.toContain(item.id);
          seen.push(item.id);
        }
        cursor = res.body.nextCursor;
      } while (cursor);
      expect(seen).toEqual(
        rows
          .filter((row) => ['COMPLETED', 'CLOSED'].includes(row.status))
          .map((row) => String(row.id)),
      );
      expect(seen).toHaveLength(counts.completed + counts.closed);
      for (const status of [
        'RECEIVED',
        'IN_PROGRESS',
        'COMPLETED',
        'CLOSED',
      ] as const) {
        const res = await call('get', base)
          .query({ status, limit: 100 })
          .expect(200);
        expect(res.body.items.map((item: { id: string }) => item.id)).toEqual(
          rows
            .filter((row) => row.status === status)
            .slice(0, 100)
            .map((row) => String(row.id)),
        );
      }
      for (const query of [
        { limit: 0 },
        { limit: 101 },
        { status: 'UNKNOWN' },
        { cursor: 'bad' },
        {
          cursor: Buffer.from(
            [
              staffA.organizationId,
              'ALL',
              '+010000-01-01T00:00:00.000Z',
              '1',
            ].join('|'),
          ).toString('base64url'),
        },
        { status: 'DONE', cursor: all.body.nextCursor },
      ]) {
        documented(
          base,
          'get',
          await call('get', base).query(query).expect(422),
        );
      }
    });
    it('두 클럽의 최초 읽음·메모를 공유하고 미열람만 한 건 줄인다', async () => {
      const path = await fixture(null);
      const unread = async () =>
        (await visibleRows()).filter((row) => row.readAt === null).length;
      const before = await unread();
      const counts = (await call('get', base)).body.counts;
      const [one, two] = await Promise.all([
        call('put', path + '/read', a).expect(204),
        call('put', path + '/read', b).expect(204),
      ]);
      documented(detail + '/read', 'put', one);
      expect(two.text).toBe('');
      const initial = await call('get', path).expect(200);
      documented(detail, 'get', initial);
      expect(initial.body).toMatchObject({
        organizationId: null,
        status: 'RECEIVED',
        contactName: '접수 당시 이름',
        contactPhone: '00000003000',
        supportRequested: false,
      });
      expect([String(staffA.id), String(staffB.id)]).toContain(
        initial.body.readBy,
      );
      expect(initial.body.readAt).toBeTruthy();
      await call(
        'put',
        path + '/read',
        initial.body.readBy === String(staffA.id) ? b : a,
      ).expect(204);
      expect((await call('get', path, b)).body).toEqual(initial.body);
      expect(await unread()).toBe(before - 1);
      expect((await call('get', base)).body.counts).toEqual(counts);
      const memo = await call('patch', path)
        .send({ memo: '오후 회신' })
        .expect(200);
      documented(detail, 'patch', memo);
      expect((await call('get', path, b)).body.memo).toBe('오후 회신');
      expect(
        (await call('patch', path, b).send({ memo: null }).expect(200)).body
          .memo,
      ).toBeNull();
      for (const body of [
        {},
        { memo: 5 },
        { memo: '오전', status: 'CLOSED' },
        { memo: '글'.repeat(21846) },
      ])
        documented(
          detail,
          'patch',
          await call('patch', path).send(body).expect(422),
        );
    });
    it('경합하는 종료 요청 하나만 반영하고 재처리·동일 상태 요청을 지원한다', async () => {
      const path = await fixture(null);
      const url = path + '/transitions';
      const change = (status: string, cookie = a) =>
        call('post', url, cookie).send({ status });
      for (const status of ['DONE', 'RECEIVED', '잘못된 값'])
        documented(
          detail + '/transitions',
          'post',
          await change(status).expect(422),
        );
      documented(
        detail + '/transitions',
        'post',
        await change('COMPLETED').expect(409),
      );
      await change('IN_PROGRESS').expect(200);
      const competing = await Promise.all([
        change('COMPLETED'),
        change('CLOSED', b),
      ]);
      expect(
        competing.map((res) => res.status).sort((left, right) => left - right),
      ).toEqual([200, 409]);
      for (const res of competing)
        documented(detail + '/transitions', 'post', res);
      const saved = competing.find((res) => res.status === 200)!.body;
      expect((await change(saved.status).expect(200)).body).toEqual(saved);
      expect((await call('get', path, b)).body.status).toBe(saved.status);
      await change('IN_PROGRESS').expect(200);
      await change('COMPLETED').expect(200);
      await change('IN_PROGRESS').expect(200);
      await change('CLOSED').expect(200);
      await change('IN_PROGRESS').expect(200);
      const fresh = await fixture(staffA.organizationId);
      await call('post', fresh + '/transitions')
        .send({ status: 'CLOSED' })
        .expect(200);
    });
    it('시드를 재실행해도 문의 수와 기존 메모가 유지된다', async () => {
      const [seed] = await db
        .select()
        .from(inquiry)
        .where(
          and(
            eq(inquiry.businessProfileId, companyId),
            eq(
              inquiry.requestKeyHash,
              digest('dev-org-inquiries-v1/0/targeted'),
            ),
          ),
        );
      const before = await db
        .select({ id: inquiry.id })
        .from(inquiry)
        .orderBy(inquiry.id);
      try {
        await call('patch', base + '/' + seed.id)
          .send({ memo: '시드 후 유지' })
          .expect(200);
        await seedDevInquiries(db);
        expect(
          await db.select({ id: inquiry.id }).from(inquiry).orderBy(inquiry.id),
        ).toEqual(before);
        expect((await call('get', base + '/' + seed.id)).body.memo).toBe(
          '시드 후 유지',
        );
      } finally {
        await db
          .update(inquiry)
          .set({ memo: seed.memo, updatedAt: seed.updatedAt })
          .where(eq(inquiry.id, seed.id));
      }
    });
  },
);
