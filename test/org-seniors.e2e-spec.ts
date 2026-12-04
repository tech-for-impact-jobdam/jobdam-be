import type { INestApplication } from '@nestjs/common';
import type { ResponseObject, SchemaObject } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { randomUUID, randomInt } from 'node:crypto';
import { eq, isNull, or } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { SessionService } from '../src/auth/session.service.js';
import { devLoginPhone } from '../src/auth/dev-test-phones.js';
import { DRIZZLE, type Database } from '../src/db/database.tokens.js';
import { seedDevAccounts } from '../src/db/seed-dev-accounts.js';
import { seedOrgSeniors } from '../src/db/seed-org-seniors.js';
import {
  member,
  orgStaff,
  seniorProfile,
  seniorExperience,
  businessInquiry,
  businessProfile,
  organization,
  jobAssignment,
} from '../src/db/schema.js';
import { createApiDocument } from '../src/swagger.js';

const pool = '/v1/org/seniors',
  detail = pool + '/{seniorId}',
  patch = detail + '/selection',
  connect = pool + '/connect',
  dashboard = '/v1/org/dashboard';
function conforms(schema: SchemaObject, value: unknown): boolean {
  if (value === null) return schema.nullable === true;
  if (schema.oneOf)
    return (
      schema.oneOf.filter((s) => conforms(s as SchemaObject, value)).length ===
      1
    );
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (schema.type === 'object') {
    if (typeof value !== 'object' || Array.isArray(value)) return false;
    const obj = value as Record<string, unknown>;
    return (
      (schema.required ?? []).every((k) => Object.hasOwn(obj, k)) &&
      Object.entries(obj).every(([k, v]) => {
        const prop = schema.properties?.[k];
        return prop
          ? conforms(prop as SchemaObject, v)
          : schema.additionalProperties !== false;
      })
    );
  }
  if (schema.type === 'array')
    return (
      Array.isArray(value) &&
      value.every((v) => conforms(schema.items as SchemaObject, v))
    );
  if (schema.type === 'integer') return Number.isInteger(value);
  return typeof value === schema.type;
}
describe.skipIf(process.env.ORG_SENIORS_MYSQL_TEST !== '1')(
  '기관 인력풀과 대시보드 (임시 MySQL)',
  () => {
    let app: INestApplication,
      db: Database,
      paths: ReturnType<typeof createApiDocument>['paths'],
      owner: string,
      other: string,
      wrong: string;
    const http = () => request(app.getHttpServer());
    const get = (path: string, cookie = owner) =>
      http().get(path).set('Cookie', cookie);
    function documented(
      path: string,
      method: 'get' | 'patch' | 'post',
      res: request.Response,
    ) {
      const op = paths[path][method]!;
      expect(op.security).toEqual([{ cookie: [] }]);
      const response = op.responses[res.status] as ResponseObject;
      expect(
        conforms(
          response.content!['application/json'].schema as SchemaObject,
          res.body,
        ),
        JSON.stringify(res.body),
      ).toBe(true);
    }
    async function cookie(id: number) {
      return db.transaction(
        async (tx) =>
          '__Host-jobdam_session=' +
          (await app.get(SessionService).issue(tx, id)),
      );
    }
    async function login(phone: string) {
      const challenge = await http()
        .post('/v1/auth/otp-challenges')
        .send({ phone, role: 'ORG_STAFF', authType: 'LOGIN' })
        .expect(201);
      const res = await http()
        .post('/v1/auth/otp-verifications')
        .send({
          phoneVerificationId: challenge.body.phoneVerificationId,
          code: '020718',
        })
        .expect(200);
      return '__Host-jobdam_session=' + res.body.sessionId;
    }
    beforeAll(async () => {
      if (process.env.DB_NAME !== 'jobdam_auth_test')
        throw Error('전용 임시 MySQL이 필요합니다.');
      vi.stubEnv('JOBDAM_DEPLOY_ENV', 'local');
      vi.stubEnv('AUTH_OTP_KEY', 'b'.repeat(64));
      vi.stubEnv('AUTH_REPLAY_KEY', 'c'.repeat(64));
      const module = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = module.createNestApplication();
      await app.init();
      db = app.get(DRIZZLE);
      paths = createApiDocument(app).paths;
      await seedDevAccounts(db);
      await seedOrgSeniors(db);
      owner = await login(devLoginPhone('ORG_STAFF', 8));
      other = await login(devLoginPhone('ORG_STAFF', 9));
      const [senior] = await db
        .select({ id: member.id })
        .from(member)
        .where(eq(member.phone, devLoginPhone('SENIOR', 8)));
      wrong = await cookie(senior.id);
    }, 30000);
    afterAll(async () => {
      if (app) await app.close();
      vi.unstubAllEnvs();
    });
    it('세션·역할 오류를 다섯 경로에서 반환한다', async () => {
      for (const [method, path] of [
        ['get', '/v1/org/me'],
        ['get', dashboard],
        ['get', pool],
        ['get', detail],
        ['patch', patch],
        ['post', connect],
      ] as const) {
        for (const [key, status] of [
          ['', 401],
          [wrong, 403],
        ] as const) {
          const res = await http()
            [method](path.replace('{seniorId}', '1'))
            .set('Cookie', key)
            .expect(status);
          documented(path, method, res);
        }
      }
    });
    it('로그인 후 이름과 경력을 별도로 검색하고 참여 유형·상태를 페이지 분할 전에 적용한다', async () => {
      const me = await get('/v1/org/me').expect(200);
      documented('/v1/org/me', 'get', me);
      expect(me.body).toMatchObject({
        organizationName: 'Dev 테스트 시니어클럽 8',
        consents: { terms: true, privacy: true },
      });
      const received = { applicationStatus: 'RECEIVED' };
      const list = await get(pool).query(received).expect(200);
      documented(pool, 'get', list);
      expect(
        list.body.items.map(
          (i: { participationType: string | null }) => i.participationType,
        ),
      ).toEqual([null, 'TYPE_3', 'TYPE_2', 'TYPE_1']);
      for (const [q, name] of [
        ['한봄결', '한봄결'],
        ['방문객 안내', '문가람'],
      ]) {
        const result = await get(pool).query({ q }).expect(200);
        expect(result.body.items.map((x: { name: string }) => x.name)).toEqual([
          name,
        ]);
      }
      expect((await get(pool).query({ q: 'TYPE_2' })).body.items).toEqual([]);
      const f = await get(pool)
        .query({
          q: '안내',
          participationType: 'TYPE_2',
          profileState: 'COMPLETE',
          assignmentStatus: 'UNASSIGNED',
          applicationStatus: 'RECEIVED',
        })
        .expect(200);
      expect(f.body.items).toHaveLength(1);
      const first = await get(pool).query({ ...received, limit: 2 });
      const second = await get(pool).query({
        ...received,
        limit: 2,
        cursor: first.body.nextCursor,
      });
      expect([...first.body.items, ...second.body.items]).toEqual(
        list.body.items,
      );
      expect(second.body.nextCursor).toBeNull();
      for (const query of [
        { limit: '0' },
        { limit: '101' },
        { cursor: 'bad!' },
        { participationType: 'TYPE_4' },
      ])
        await get(pool).query(query).expect(422);
    });
    it('상세 탭·미완성 유형 표시·선발 부분 변경과 타 클럽 404를 검증한다', async () => {
      const list = await get(pool).query({ q: '한봄결' });
      const target = list.body.items[0].seniorId as string;
      const url = pool + '/' + target;
      const [exp] = await db
        .select({ id: seniorExperience.id })
        .from(seniorExperience)
        .where(eq(seniorExperience.seniorProfileId, Number(target)));
      await db
        .update(seniorExperience)
        .set({ fileUrl: 'fixture-document', source: 'INTERVIEW' })
        .where(eq(seniorExperience.id, exp.id));
      for (const section of [
        'WORK_PROFILE',
        'ADMIN',
        'CONDITIONS',
        'EVIDENCE',
      ]) {
        const res = await get(url).query({ section }).expect(200);
        documented(detail, 'get', res);
        if (section === 'ADMIN' || section === 'WORK_PROFILE')
          expect(res.body.participationType).toBe('TYPE_1');
        if (section === 'EVIDENCE') {
          expect(res.body.documents).toHaveLength(1);
          expect(res.body.sources.length).toBeGreaterThan(1);
        }
        await get(url, other).query({ section }).expect(404);
      }
      const change = (cookie: string, body: object) =>
        http()
          .patch(url + '/selection')
          .set('Cookie', cookie)
          .send(body);
      await change(other, { applicationStatus: 'REJECTED' }).expect(404);
      const res = await change(owner, { applicationStatus: 'SELECTED' }).expect(
        200,
      );
      documented(patch, 'patch', res);
      expect(res.body.eligibilityStatus).toBe('UNCHECKED');
      await seedOrgSeniors(db);
      expect(
        (await get(url).query({ section: 'ADMIN' })).body.applicationStatus,
      ).toBe('SELECTED');
      await change(owner, { applicationStatus: 'RECEIVED' }).expect(200);
      for (const body of [
        {},
        { participationType: 'TYPE_3' },
        { applicationStatus: 'INVALID' },
      ])
        await change(owner, body).expect(422);
      await get(url).query({ section: 'UNKNOWN' }).expect(422);
      const incomplete = (await get(pool).query({ q: '서하늘' })).body.items[0];
      await db
        .update(seniorProfile)
        .set({ participationType: 'TYPE_3' })
        .where(eq(seniorProfile.id, Number(incomplete.seniorId)));
      for (const section of ['ADMIN', 'WORK_PROFILE'])
        expect(
          (await get(pool + '/' + incomplete.seniorId).query({ section })).body
            .participationType,
        ).toBe('TYPE_3');
      expect(
        (await get(pool).query({ participationType: 'TYPE_3' })).body.items,
      ).toHaveLength(2);
      await db
        .update(seniorProfile)
        .set({ participationType: null })
        .where(eq(seniorProfile.id, Number(incomplete.seniorId)));
    });
    it('중개기관 연결 시 참여 유형과 사업 유형을 함께 동기화하고 점수를 배정한다', async () => {
      const response = await http()
        .post(connect)
        .set('Cookie', owner)
        .expect(200);
      documented(connect, 'post', response);
      expect(response.body.connected).toBe(true);
      expect(response.body.updatedCount).toBeGreaterThanOrEqual(4);
      expect(response.body.participationTypeCounts).toEqual(
        expect.objectContaining({
          TYPE_1: expect.any(Number),
          TYPE_2: expect.any(Number),
          TYPE_3: expect.any(Number),
        }),
      );
      expect(response.body.programTypeCounts).toEqual(
        expect.objectContaining({
          PUBLIC_SERVICE: expect.any(Number),
          COMPETENCY: expect.any(Number),
          COMMUNITY: expect.any(Number),
        }),
      );
      const detailResponse = await get(pool + '/1')
        .query({ section: 'ADMIN' })
        .expect(200);
      expect(['TYPE_1', 'TYPE_2', 'TYPE_3']).toContain(
        detailResponse.body.participationType,
      );
      expect(['PUBLIC_SERVICE', 'COMPETENCY', 'COMMUNITY']).toContain(
        detailResponse.body.programType,
      );
      expect(detailResponse.body.seniorSelection).toBeGreaterThanOrEqual(70);
      expect(detailResponse.body.seniorSelection).toBeLessThanOrEqual(100);
    });
    it('③의 일자리와 ⑥의 접수 행을 조회해 클럽별 정원·최근 제안·문의 수를 대조한다', async () => {
      const phone = () => '010' + String(randomInt(100000000)).padStart(8, '0');
      const [org] = await db
        .insert(organization)
        .values({ name: randomUUID() })
        .$returningId();
      const agreements = {
        termsAgreedAt: new Date(),
        privacyAgreedAt: new Date(),
      };
      const [staff, biz] = await db
        .insert(member)
        .values([
          { ...agreements, role: 'ORG_STAFF', phone: phone() },
          {
            ...agreements,
            role: 'BUSINESS',
            phone: phone(),
            name: '예시 담당자',
          },
        ])
        .$returningId();
      const [staffRow] = await db
        .insert(orgStaff)
        .values({ organizationId: org.id, memberId: staff.id })
        .$returningId();
      await db.insert(businessProfile).values({
        memberId: biz.id,
        companyName: '예시회사',
        approvedAt: new Date(),
      });
      const actor = await cookie(staff.id),
        business = await cookie(biz.id);
      const before = (await get(dashboard, actor)).body;
      const otherBefore = (await get(dashboard, other).expect(200)).body;
      expect(before.assignments).toBeNull();
      const created = await http()
        .post('/v1/org/jobs')
        .set('Cookie', actor)
        .send({
          title: '기관 안내',
          programType: 'COMMUNITY',
          jobType: 'TYPE_2',
          regionId: '1',
          workDays: ['MON'],
          capacity: 8,
          occupiedCount: 2,
        })
        .expect(201);
      const statuses = [
        'PENDING_APPROVAL',
        'PROPOSED',
        'ACCEPTED',
        'ACCEPTED',
        'ACCEPTED',
        'CANCELED',
        'CANCELED',
        'DRAFT',
      ] as const;
      let publicId = '';
      for (const [i, status] of statuses.entries()) {
        const [s] = await db
          .insert(seniorProfile)
          .values({
            organizationId: org.id,
            name: '배정' + i,
            phone: phone(),
            isPublic: true,
          })
          .$returningId();
        await db.insert(jobAssignment).values({
          jobId: Number(created.body.id),
          seniorProfileId: s.id,
          status,
          proposedBy: i === 5 ? staffRow.id : null,
        });
        if (!publicId) {
          const [p] = await db
            .select({ key: seniorProfile.publicId })
            .from(seniorProfile)
            .where(eq(seniorProfile.id, s.id));
          publicId = p.key;
        }
      }
      await db.insert(seniorProfile).values(
        ['가', '나', '다'].map((suffix) => ({
          organizationId: org.id,
          phone: phone(),
          name: '대기' + suffix,
        })),
      );
      const firstPage = (await get(pool, actor).expect(200)).body;
      expect(firstPage.items).toHaveLength(10);
      expect(
        (
          await get(pool, actor)
            .query({ cursor: firstPage.nextCursor })
            .expect(200)
        ).body.items,
      ).toHaveLength(1);
      const post = (target?: string) =>
        http()
          .post('/v1/business/inquiries')
          .set('Cookie', business)
          .set('Idempotency-Key', randomUUID())
          .send({
            publicId: target,
            content: '오전 안내',
            contactConsent: true,
          });
      for (const status of [
        'RECEIVED',
        'IN_PROGRESS',
        'COMPLETED',
        'CLOSED',
      ] as const) {
        const row = await post(publicId).expect(201);
        await db
          .update(businessInquiry)
          .set({ status, readAt: new Date() })
          .where(eq(businessInquiry.id, Number(row.body.id)));
      }
      await post().expect(201);
      const res = await get(dashboard, actor).expect(200);
      documented(dashboard, 'get', res);
      expect(res.body.jobs.remaining).toBe(1);
      expect((await get('/v1/org/jobs', actor)).body.items[0].remaining).toBe(
        1,
      );
      expect(res.body.assignments).toEqual({
        pending: 1,
        confirmed: 3,
        unassigned: 7,
      });
      expect(
        res.body.recentOffers.map((o: { name: string }) => o.name),
      ).toEqual(['배정5', '배정4', '배정3', '배정2']);
      const counts = res.body.inquiries,
        old = before.inquiries;
      expect([
        counts.total - old.total,
        counts.unread - old.unread,
        counts.received - old.received,
        counts.inProgress - old.inProgress,
        counts.completed + counts.closed - old.completed - old.closed,
      ]).toEqual([5, 1, 2, 1, 2]);
      // ⑦ 목록과 같은 수신 범위에서 실제 행을 읽어 완료 탭과 미열람 건수를 대조한다.
      const inbox = await db
        .select({
          status: businessInquiry.status,
          readAt: businessInquiry.readAt,
        })
        .from(businessInquiry)
        .where(
          or(
            eq(businessInquiry.organizationId, org.id),
            isNull(businessInquiry.organizationId),
          ),
        );
      expect(counts.total).toBe(inbox.length);
      expect(counts.unread).toBe(
        inbox.filter((row) => row.readAt === null).length,
      );
      expect(counts.completed + counts.closed).toBe(
        inbox.filter((row) => ['COMPLETED', 'CLOSED'].includes(row.status))
          .length,
      );
      const outsider = await get(dashboard, other);
      expect(outsider.body.recentOffers).toEqual(otherBefore.recentOffers);
      expect(outsider.body.jobs.remaining).toBe(otherBefore.jobs.remaining);
      expect(outsider.body.inquiries.total).toBe(
        otherBefore.inquiries.total + 1,
      );
    });
  },
);
