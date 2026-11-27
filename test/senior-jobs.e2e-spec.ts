import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { ResponseObject, SchemaObject } from '@nestjs/swagger';
import { and, eq, count, like } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { devLoginPhone } from '../src/auth/dev-test-phones.js';
import { SessionService } from '../src/auth/session.service.js';
import { DRIZZLE, type Database } from '../src/db/database.tokens.js';
import { seedDevAccounts } from '../src/db/seed-dev-accounts.js';
import { seedDevJobInterests } from '../src/db/seed-dev-job-interests.js';
import {
  job,
  jobInterest,
  jobAssignment,
  member,
  seniorProfile,
} from '../src/db/schema.js';
import { createApiDocument } from '../src/swagger.js';
import { matches } from './match-openapi-schema.js';

const jobs = '/v1/jobs';
const interests = '/v1/seniors/me/interests';
const counts = { remaining: 1, pending: 1, confirmed: 3 };
describe.skipIf(process.env.SENIOR_JOBS_MYSQL_TEST !== '1')(
  '시니어 일자리·관심 (MySQL)',
  () => {
    let app: INestApplication,
      db: Database,
      paths: ReturnType<typeof createApiDocument>['paths'];
    let a: string,
      b: string,
      staff: string,
      id: string,
      closed: string,
      orgId: number;
    const http = () => request(app.getHttpServer());
    const detail = (cookie = '') =>
      http()
        .get(jobs + '/' + id)
        .set('Cookie', cookie);
    const list = (cookie = '', query: object = {}) =>
      http().get(jobs).set('Cookie', cookie).query(query);
    const change = (method: 'put' | 'delete', cookie: string, target = id) =>
      http()
        [method](interests + '/' + target)
        .set('Cookie', cookie);
    async function session(phone: string) {
      const [account] = await db
        .select({ id: member.id })
        .from(member)
        .where(eq(member.phone, phone));
      return (
        '__Host-jobdam_session=' +
        (await db.transaction((tx) =>
          app.get(SessionService).issue(tx, account.id),
        ))
      );
    }
    function documented(
      path: string,
      method: 'get' | 'put' | 'delete',
      res: request.Response,
    ) {
      const op = paths[path][method]!;
      expect(op.security).toEqual(
        method === 'get' ? [{}, { cookie: [] }] : [{ cookie: [] }],
      );
      const response = op.responses[res.status] as ResponseObject;
      expect(response.description).toBeTruthy();
      if (res.status === 204) {
        expect(res.text).toBe('');
        expect(response.content).toBeUndefined();
      } else {
        const schema = response.content!['application/json']
          .schema as SchemaObject;
        matches(schema, res.body);
        if (res.status === 200) matches(schema, schema.example);
      }
    }
    beforeAll(async () => {
      if (process.env.DB_NAME !== 'jobdam_auth_test')
        throw Error('Use a disposable jobdam_auth_test database');
      vi.stubEnv('JOBDAM_DEPLOY_ENV', 'local');
      const mod = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = mod.createNestApplication();
      await app.init();
      db = app.get(DRIZZLE);
      paths = createApiDocument(app).paths;
      await seedDevAccounts(db);
      await seedDevJobInterests(db);
      [a, b, staff] = await Promise.all([
        session(devLoginPhone('SENIOR', 0)),
        session(devLoginPhone('SENIOR', 1)),
        session(devLoginPhone('ORG_STAFF', 0)),
      ]);
      const [open] = await db
        .select()
        .from(job)
        .where(eq(job.title, '[예시 0] 복지관 안내'));
      const [ended] = await db
        .select()
        .from(job)
        .where(eq(job.title, '[예시 0] 모집 종료 안내'));
      id = String(open.id);
      closed = String(ended.id);
      orgId = open.organizationId;
    }, 30000);
    afterAll(async () => {
      if (app) await app.close();
      vi.unstubAllEnvs();
    });
    it('returns the same seats for all viewers and personalizes the list and detail only for the owner', async () => {
      for (const [cookie, interested] of [
        ['', false],
        [a, true],
        [b, false],
        [staff, false],
        ['__Host-jobdam_session=invalid', false],
      ] as const) {
        const res = await detail(cookie)
          .expect(200)
          .expect('Cache-Control', 'private, no-store');
        documented(jobs + '/{jobId}', 'get', res);
        expect(res.body).toMatchObject({
          ...counts,
          interested,
          capacity: 8,
          occupiedCount: 2,
          status: 'OPEN',
          requirements: [{ requirementLevel: 'REQUIRED', requiredLevel: 1 }],
        });
        const page = await list(cookie, { limit: 100 }).expect(200);
        documented(jobs, 'get', page);
        expect(
          page.body.items.find((item: { id: string }) => item.id === id),
        ).toMatchObject({
          interested,
          remaining: 1,
          regionLabel: '대전광역시 중구',
        });
        expect(
          page.body.items.map((item: { id: string }) => item.id),
        ).not.toContain(closed);
      }
      expect(
        (await list(a, { interestOnly: true }).expect(200)).body.items.map(
          (item: { id: string }) => item.id,
        ),
      ).toContain(id);
      expect(
        (await list(b, { interestOnly: true }).expect(200)).body.items.map(
          (item: { id: string }) => item.id,
        ),
      ).not.toContain(id);
      const org = await http()
        .get('/v1/org/jobs/' + id)
        .set('Cookie', staff)
        .expect(200);
      expect(org.body).toMatchObject(counts);
    });
    it('stores one interest for simultaneous PUTs and preserves another senior and all reservations on repeated DELETE', async () => {
      const registered = await Promise.all([
        change('put', b).expect(200),
        change('put', b).expect(200),
      ]);
      for (const res of registered) {
        expect(res.body).toEqual({ jobId: id, interested: true });
        documented(interests + '/{jobId}', 'put', res);
      }
      expect(
        (
          await db
            .select({ n: count() })
            .from(jobInterest)
            .where(eq(jobInterest.jobId, Number(id)))
        )[0].n,
      ).toBe(2);
      expect((await detail(b)).body).toMatchObject({
        ...counts,
        interested: true,
      });
      for (let i = 0; i < 2; i++)
        documented(
          interests + '/{jobId}',
          'delete',
          await change('delete', b).expect(204),
        );
      expect((await detail(a)).body).toMatchObject({
        ...counts,
        interested: true,
      });
      expect((await detail(b)).body).toMatchObject({
        ...counts,
        interested: false,
      });
    });
    it('preserves user changes and row counts when the seed runs again', async () => {
      await change('delete', a).expect(204);
      try {
        const totals = () =>
          Promise.all([
            db
              .select({ n: count() })
              .from(job)
              .where(
                and(
                  eq(job.organizationId, orgId),
                  like(job.title, '[예시 0]%'),
                ),
              ),
            db
              .select({ n: count() })
              .from(jobAssignment)
              .where(eq(jobAssignment.jobId, Number(id))),
            db
              .select({ n: count() })
              .from(jobInterest)
              .where(eq(jobInterest.jobId, Number(id))),
            db
              .select({ n: count() })
              .from(seniorProfile)
              .where(like(seniorProfile.phone, '0009100000%')),
          ]);
        const before = await totals();
        await Promise.all([seedDevJobInterests(db), seedDevJobInterests(db)]);
        expect(await totals()).toEqual(before);
        expect((await detail(a)).body).toMatchObject({
          ...counts,
          interested: false,
        });
        expect((await list(a, { interestOnly: true })).body).toEqual({
          items: [],
          nextCursor: null,
        });
      } finally {
        await change('put', a).expect(200);
      }
    });
    it('paginates OPEN rows by id after filtering, including full jobs; default 20 and final cursor null', async () => {
      const [owner] = await db
        .select({ id: seniorProfile.id })
        .from(seniorProfile)
        .where(eq(seniorProfile.phone, devLoginPhone('SENIOR', 1)));
      const rows = await db
        .insert(job)
        .values(
          Array.from({ length: 21 }, (_, i) => ({
            organizationId: orgId,
            title: '페이지 ' + i,
            programType: 'COMMUNITY' as const,
            regionId: 1,
            workDays: [],
            capacity: 0,
          })),
        )
        .$returningId();
      try {
        await db
          .insert(jobInterest)
          .values(
            rows.map((row) => ({ jobId: row.id, seniorProfileId: owner.id })),
          );
        const first = await list(b, { interestOnly: true }).expect(200);
        const expected = rows.map((row) => String(row.id)).reverse();
        expect(first.body.items.map((item: { id: string }) => item.id)).toEqual(
          expected.slice(0, 20),
        );
        expect(first.body.items[0]).toMatchObject({
          remaining: 0,
          description: null,
        });
        const last = await list(b, {
          interestOnly: true,
          cursor: first.body.nextCursor,
        }).expect(200);
        expect(last.body.items[0].id).toBe(expected[20]);
        expect(last.body.items).toHaveLength(2);
        expect(last.body.nextCursor).toBeNull();
      } finally {
        for (const row of rows) await db.delete(job).where(eq(job.id, row.id));
      }
    });
    it('checks filter validity, session and role, and hides closed, draft and missing jobs', async () => {
      for (const query of [
        { interestOnly: 'yes' },
        { limit: '0' },
        { limit: '101' },
        { cursor: '!' },
        { jobType: 'TYPE_1' },
      ])
        documented(jobs, 'get', await list('', query).expect(422));
      for (const [cookie, status] of [
        ['', 401],
        ['__Host-jobdam_session=invalid', 401],
        [staff, 403],
      ] as const) {
        documented(
          jobs,
          'get',
          await list(cookie, { interestOnly: true }).expect(status),
        );
        for (const method of ['put', 'delete'] as const)
          documented(
            interests + '/{jobId}',
            method,
            await change(method, cookie).expect(status),
          );
      }
      const [draft] = await db
        .insert(job)
        .values({
          organizationId: orgId,
          title: '초안',
          status: 'DRAFT',
          regionId: 1,
          workDays: [],
          capacity: 1,
          programType: 'COMMUNITY',
        })
        .$returningId();
      for (const target of [
        String(draft.id),
        '9007199254740991',
        'invalid',
        closed,
      ]) {
        documented(
          jobs + '/{jobId}',
          'get',
          await http()
            .get(jobs + '/' + target)
            .expect(404),
        );
        await change('put', a, target).expect(404);
        if (target !== closed) await change('delete', a, target).expect(404);
      }
      const [owner] = await db
        .select({ id: seniorProfile.id })
        .from(seniorProfile)
        .where(eq(seniorProfile.phone, devLoginPhone('SENIOR', 0)));
      await db
        .insert(jobInterest)
        .values({ seniorProfileId: owner.id, jobId: Number(closed) });
      expect(
        (await list(a, { interestOnly: true })).body.items.map(
          (item: { id: string }) => item.id,
        ),
      ).not.toContain(closed);
      await change('delete', a, closed).expect(204);
      expect(
        await db
          .select()
          .from(jobInterest)
          .where(
            and(
              eq(jobInterest.jobId, Number(closed)),
              eq(jobInterest.seniorProfileId, owner.id),
            ),
          ),
      ).toHaveLength(0);
    });
  },
);
