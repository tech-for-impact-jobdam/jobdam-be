import type { INestApplication } from '@nestjs/common';
import type { ResponseObject, SchemaObject } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { randomUUID, randomInt } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { SessionService } from '../src/auth/session.service.js';
import { DRIZZLE, type Database } from '../src/db/database.tokens.js';
import type { MemberRole, JobAssignmentStatus } from '../src/db/enums.js';
import {
  job,
  jobAssignment,
  member,
  organization,
  orgStaff,
  profileItem,
  seniorProfile,
} from '../src/db/schema.js';
import { createApiDocument } from '../src/swagger.js';

const path = '/v1/org/jobs';
const base = {
  title: '기관 안내',
  programType: 'COMMUNITY',
  jobType: 'TYPE_2',
  regionId: '1',
  workDays: ['MON'],
  capacity: 8,
  occupiedCount: 2,
};
const requirement = {
  profileItemId: '1',
  requirementLevel: 'REQUIRED',
  requiredLevel: 1,
};
function matches(schema: SchemaObject, value: unknown) {
  if (value === null) {
    expect(schema.nullable).toBe(true);
    return;
  }
  if (schema.type === 'object') {
    expect(value).toBeTypeOf('object');
    const obj = value as Record<string, unknown>;
    for (const field of schema.required ?? [])
      expect(Object.hasOwn(obj, field)).toBe(true);
    for (const [key, item] of Object.entries(obj)) {
      const property = schema.properties?.[key];
      expect(property, key).toBeDefined();
      matches(property as SchemaObject, item);
    }
  } else if (schema.type === 'array') {
    expect(Array.isArray(value)).toBe(true);
    for (const item of value as unknown[])
      matches(schema.items as SchemaObject, item);
  } else if (schema.type === 'integer')
    expect(Number.isInteger(value)).toBe(true);
  else expect(typeof value).toBe(schema.type);
  if (schema.enum) expect(schema.enum).toContain(value);
  if (schema.pattern) expect(value).toMatch(new RegExp(schema.pattern));
  if (schema.format === 'date-time')
    expect(
      Number.isNaN(Date.parse(typeof value === 'string' ? value : '')),
    ).toBe(false);
}
describe.skipIf(process.env.ORG_JOBS_MYSQL_TEST !== '1')(
  '기관 일자리 (MySQL)',
  () => {
    let app: INestApplication,
      db: Database,
      paths: ReturnType<typeof createApiDocument>['paths'];
    let owner: string,
      other: string,
      senior: string,
      noOrg: string,
      org: number;
    const http = () => request(app.getHttpServer());
    async function account(role: MemberRole, orgId?: number) {
      const now = new Date();
      return db.transaction(async (tx) => {
        const [m] = await tx
          .insert(member)
          .values({
            phone: '010' + String(randomInt(100000000)).padStart(8, '0'),
            role,
            termsAgreedAt: now,
            privacyAgreedAt: now,
          })
          .$returningId();
        if (orgId !== undefined)
          await tx
            .insert(orgStaff)
            .values({ memberId: m.id, organizationId: orgId });
        return (
          '__Host-jobdam_session=' +
          (await app.get(SessionService).issue(tx, m.id))
        );
      });
    }
    beforeAll(async () => {
      if (process.env.DB_NAME !== 'jobdam_auth_test')
        throw Error('Use a migrated, disposable jobdam_auth_test database');
      const mod = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = mod.createNestApplication();
      await app.init();
      db = app.get(DRIZZLE);
      paths = createApiDocument(app).paths;
      const [a, b] = await db
        .insert(organization)
        .values([{ name: randomUUID() }, { name: randomUUID() }])
        .$returningId();
      org = a.id;
      owner = await account('ORG_STAFF', org);
      other = await account('ORG_STAFF', b.id);
      senior = await account('SENIOR');
      noOrg = await account('ORG_STAFF');
    });
    afterAll(async () => {
      if (app) await app.close();
    });
    function documented(
      url: string,
      method: 'get' | 'post' | 'patch',
      res: request.Response,
    ) {
      const op = paths[url][method]!;
      expect(op.security).toEqual([{ cookie: [] }]);
      const response = op.responses[res.status] as ResponseObject;
      matches(
        response.content!['application/json'].schema as SchemaObject,
        res.body,
      );
    }
    const post = (body: object, cookie = owner) =>
      http().post(path).set('Cookie', cookie).send(body);
    const get = (id: string, cookie = owner) =>
      http()
        .get(path + '/' + id)
        .set('Cookie', cookie);
    const patch = (id: string, body: object, cookie = owner) =>
      http()
        .patch(path + '/' + id)
        .set('Cookie', cookie)
        .send(body);
    async function assign(jobId: number, status: JobAssignmentStatus) {
      const [profile] = await db
        .insert(seniorProfile)
        .values({
          name: '테스트',
          phone: '010' + String(randomInt(100000000)).padStart(8, '0'),
        })
        .$returningId();
      const [row] = await db
        .insert(jobAssignment)
        .values({ seniorProfileId: profile.id, jobId, status })
        .$returningId();
      return row.id;
    }
    it('enforces session, role and organization on all four paths', async () => {
      const {
        body: { id },
      } = await post(base).expect(201);
      for (const [method, url] of [
        ['get', path],
        ['post', path],
        ['get', path + '/' + id],
        ['patch', path + '/' + id],
      ] as const) {
        for (const [cookie, status] of [
          ['', 401],
          [senior, 403],
          [noOrg, 403],
        ] as const) {
          const res = await http()
            [method](url)
            .set('Cookie', cookie)
            .expect(status);
          documented(url === path ? path : path + '/{jobId}', method, res);
        }
      }
      for (const target of [id, '9007199254740991']) {
        await get(target, other).expect(404);
        await patch(target, { title: '다른 기관' }, other).expect(404);
      }
    });
    it('atomically creates and replaces conditions, distinguishes omitted and null, and rejects invalid references', async () => {
      const created = await post({
        ...base,
        scheduleNote: '메모',
        requirements: [requirement],
      }).expect(201);
      documented(path, 'post', created);
      const { id } = created.body;
      expect(created.body).toEqual({ id, status: 'OPEN', remaining: 6 });
      await patch(id, { title: '변경', jobType: 'TYPE_3' }).expect(200);
      const first = await get(id).expect(200);
      documented(path + '/{jobId}', 'get', first);
      expect(first.body).toMatchObject({
        requirements: [requirement],
        scheduleNote: '메모',
        jobType: 'TYPE_3',
        payType: 'MONTHLY',
        organizationId: String(org),
      });
      const second = { ...requirement, profileItemId: '2' };
      const changed = await patch(id, {
        requirements: [second],
        scheduleNote: null,
      }).expect(200);
      documented(path + '/{jobId}', 'patch', changed);
      await patch(id, {
        title: '실패',
        requirements: [{ ...second, profileItemId: '99999999' }],
      }).expect(422);
      await patch(id, { requirements: [second, second] }).expect(422);
      expect((await get(id)).body).toMatchObject({
        title: '변경',
        scheduleNote: null,
        requirements: [second],
      });
      await patch(id, { requirements: [] }).expect(200);
      expect((await get(id)).body.requirements).toEqual([]);
      const unique = randomUUID();
      await post({
        ...base,
        title: unique,
        requirements: [{ ...requirement, profileItemId: '99999999' }],
      }).expect(422);
      expect(
        await db.select({ id: job.id }).from(job).where(eq(job.title, unique)),
      ).toHaveLength(0);
      for (const value of [undefined, null, 'TYPE_4'])
        await post({ ...base, jobType: value }).expect(422);
      const bad = await patch(id, { jobType: null }).expect(422);
      documented(path + '/{jobId}', 'patch', bad);
      await patch(id, { regionId: '99999999' }).expect(422);
      await post({ ...base, occupiedCount: 9 }).expect(422);
    });
    it.each([
      ['WALK_STAIRS', 1, 2],
      ['WORK_DAY_MON', 0, 2],
      ['HAND_GENERAL', 2, 3],
      ['WALK_DURATION', 3, 0],
    ] as const)(
      'validates %s levels on create and replace',
      async (code, valid, invalid) => {
        const [item] = await db
          .select({ id: profileItem.id })
          .from(profileItem)
          .where(eq(profileItem.code, code));
        const condition = {
          ...requirement,
          profileItemId: String(item.id),
          requiredLevel: valid,
        };
        const bad = { ...condition, requiredLevel: invalid };
        const rejected = await post({ ...base, requirements: [bad] }).expect(
          422,
        );
        expect(rejected.body.details.fieldErrors[0].field).toBe(
          'requirements[0].requiredLevel',
        );
        const {
          body: { id },
        } = await post({ ...base, requirements: [condition] }).expect(201);
        const update = await patch(id, { requirements: [bad] }).expect(422);
        expect(update.body.details.fieldErrors[0].field).toBe(
          'requirements[0].requiredLevel',
        );
        expect((await get(id)).body.requirements).toEqual([condition]);
      },
    );
    it('counts each holding status once, allows closure, and preserves reservations', async () => {
      const {
        body: { id },
      } = await post({ ...base, requirements: [requirement] }).expect(201);
      let proposed = 0;
      for (const status of [
        'PENDING_APPROVAL',
        'PROPOSED',
        'ACCEPTED',
        'ACCEPTED',
        'ACCEPTED',
        'DRAFT',
        'REJECTED',
        'CANCELED',
      ] as const) {
        const assignment = await assign(Number(id), status);
        if (status === 'PROPOSED') proposed = assignment;
      }
      expect((await get(id)).body).toMatchObject({
        remaining: 1,
        pending: 1,
        confirmed: 3,
      });
      expect(
        (await http().get(path).set('Cookie', owner)).body.items.find(
          (item: { id: string }) => item.id === id,
        ),
      ).toMatchObject({ remaining: 1, pending: 1, confirmed: 3 });
      await db
        .update(jobAssignment)
        .set({ status: 'ACCEPTED' })
        .where(eq(jobAssignment.id, proposed));
      expect((await get(id)).body).toMatchObject({
        remaining: 1,
        pending: 0,
        confirmed: 4,
      });
      for (const input of [
        { jobType: 'TYPE_1' },
        { workDays: ['FRI'] },
        { requirements: [] },
      ]) {
        const res = await patch(id, input).expect(409);
        documented(path + '/{jobId}', 'patch', res);
      }
      await patch(id, {
        requirements: [requirement],
        workDays: ['MON'],
      }).expect(200);
      await patch(id, { capacity: 6 }).expect(422);
      await patch(id, { occupiedCount: 4 }).expect(422);
      const closed = await patch(id, { capacity: 7, status: 'CLOSED' }).expect(
        200,
      );
      expect(closed.body).toEqual({ id, status: 'CLOSED', remaining: 0 });
      expect((await get(id)).body).toMatchObject({
        remaining: 0,
        confirmed: 4,
        requirements: [requirement],
      });
    });
    it('applies search, type and vacancy before paginating and preserves unclassified rows', async () => {
      const term = randomUUID();
      const query = (filters: object) =>
        http()
          .get(path)
          .query({ q: term, ...filters })
          .set('Cookie', owner);
      const ids: string[] = [];
      for (let i = 0; i < 11; i++)
        ids.unshift(
          (await post({ ...base, description: term }).expect(201)).body.id,
        );
      const full = (
        await post({ ...base, title: term, capacity: 2 }).expect(201)
      ).body.id;
      await post({ ...base, title: term, jobType: 'TYPE_1' }).expect(201);
      await post({ ...base, title: term }, other).expect(201);
      const [legacy] = await db
        .insert(job)
        .values({
          title: term,
          organizationId: org,
          programType: 'COMMUNITY',
          regionId: 1,
          workDays: [],
          capacity: 0,
          status: 'DRAFT',
        })
        .$returningId();
      const filter = { jobType: 'TYPE_2', hasVacancy: 'true' };
      const first = await query(filter).expect(200);
      documented(path, 'get', first);
      expect(first.body.items.map((r: { id: string }) => r.id)).toEqual(
        ids.slice(0, 10),
      );
      const last = await query({
        ...filter,
        cursor: first.body.nextCursor,
      }).expect(200);
      expect(last.body.items.map((r: { id: string }) => r.id)).toEqual(
        ids.slice(10),
      );
      expect(last.body.nextCursor).toBeNull();
      expect(
        (await query({ ...filter, hasVacancy: 'false' })).body.items.map(
          (r: { id: string }) => r.id,
        ),
      ).toEqual([full]);
      expect(
        (await query({ hasVacancy: 'false' })).body.items[0],
      ).toMatchObject({
        id: String(legacy.id),
        jobType: null,
        status: 'DRAFT',
      });
      await patch(String(legacy.id), { title: '미분류' }).expect(200);
      expect((await get(String(legacy.id))).body.jobType).toBeNull();
      for (const invalid of [
        { limit: '101' },
        { cursor: '!' },
        { jobType: 'COMMUNITY' },
        { hasVacancy: 'yes' },
      ])
        await query(invalid).expect(422);
    });
    it('serializes competing capacity edits against the latest reservation and occupancy', async () => {
      const {
        body: { id },
      } = await post({ ...base, occupiedCount: 0, capacity: 2 }).expect(201);
      await assign(Number(id), 'PENDING_APPROVAL');
      const responses = await Promise.all([
        patch(id, { capacity: 1 }),
        patch(id, { occupiedCount: 1 }),
      ]);
      expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 422,
      ]);
      expect((await get(id)).body.remaining).toBe(0);
    });
  },
);
