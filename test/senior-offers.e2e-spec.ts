import type { INestApplication } from '@nestjs/common';
import type { ResponseObject, SchemaObject } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { randomInt } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { SessionService } from '../src/auth/session.service.js';
import { DRIZZLE, type Database } from '../src/db/database.tokens.js';
import {
  job,
  jobAssignment as offers,
  member,
  seniorProfile as senior,
} from '../src/db/schema.js';
import type { JobAssignmentStatus } from '../src/db/enums.js';
import { createApiDocument } from '../src/swagger.js';
import { matches } from './match-openapi-schema.js';

const home = '/v1/seniors/me/summary',
  base = '/v1/seniors/me/offers/';
const accept = { decision: 'ACCEPT', conditionsRead: true };
const reject = {
  decision: 'REJECT',
  rejectReason: '근무 시간이 맞지 않습니다.',
};
describe.skipIf(process.env.SENIOR_OFFERS_MYSQL_TEST !== '1')(
  '시니어 제안 (독립 MySQL)',
  () => {
    let app: INestApplication,
      db: Database,
      paths: ReturnType<typeof createApiDocument>['paths'],
      jobId: number;
    const members: number[] = [],
      profiles: number[] = [];
    const http = () => request(app.getHttpServer());
    const get = (path: string, cookie: string) =>
      http().get(path).set('Cookie', cookie);
    const put = (offer: number, cookie: string, key: string, body: object) =>
      http()
        .put(base + offer + '/response')
        .set('Cookie', cookie)
        .set('Idempotency-Key', key)
        .send(body);
    function documented(
      path: string,
      method: 'get' | 'put',
      res: request.Response,
    ) {
      const op = paths[path][method]!;
      expect(op.security).toEqual([{ cookie: [] }]);
      const doc = op.responses[res.status] as ResponseObject;
      const schema = doc.content!['application/json'].schema as SchemaObject;
      if (res.status < 400) matches(schema, res.body);
      else {
        expect(Object.keys(res.body).sort()).toEqual(
          [...schema.required!].sort(),
        );
        expect((schema.properties!.code as SchemaObject).enum).toContain(
          res.body.code,
        );
      }
    }
    async function persona(role: 'SENIOR' | 'BUSINESS' = 'SENIOR') {
      const phone = '00098' + randomInt(10000000, 99999999);
      const now = new Date();
      const [m] = await db
        .insert(member)
        .values({ phone, role, termsAgreedAt: now, privacyAgreedAt: now })
        .$returningId();
      members.push(m.id);
      const cookie =
        '__Host-jobdam_session=' +
        (await db.transaction((tx) => app.get(SessionService).issue(tx, m.id)));
      if (role !== 'SENIOR') return { cookie, id: 0 };
      const [p] = await db
        .insert(senior)
        .values({ memberId: m.id, name: '예시', phone })
        .$returningId();
      profiles.push(p.id);
      return { cookie, id: p.id };
    }
    async function fixture(
      profile: number,
      status: JobAssignmentStatus = 'PROPOSED',
      sent = true,
    ) {
      const [row] = await db
        .insert(offers)
        .values({
          jobId,
          seniorProfileId: profile,
          status,
          proposedAt: sent ? new Date('2020-01-01T00:00:00Z') : null,
        })
        .$returningId();
      if (status === 'PROPOSED')
        await db
          .update(senior)
          .set({ applicationStatus: 'SELECTED', assignmentStatus: 'PENDING' })
          .where(eq(senior.id, profile));
      return row.id;
    }
    const seats = async () =>
      (
        await http()
          .get('/v1/jobs/' + jobId)
          .expect(200)
      ).body.remaining as number;
    beforeAll(async () => {
      if (
        process.env.DB_NAME !== 'jobdam_senior_offers_qa' ||
        !['localhost', '127.0.0.1'].includes(process.env.DB_HOST ?? '')
      )
        throw new Error('Use isolated local jobdam_senior_offers_qa');
      vi.stubEnv('JOBDAM_DEPLOY_ENV', 'local');
      app = (
        await Test.createTestingModule({ imports: [AppModule] }).compile()
      ).createNestApplication();
      await app.init();
      db = app.get(DRIZZLE);
      paths = createApiDocument(app).paths;
      const [position] = await db
        .select({ id: job.id })
        .from(job)
        .where(eq(job.status, 'OPEN'))
        .limit(1);
      jobId = position.id;
    });
    afterAll(async () => {
      try {
        if (profiles.length)
          await db.delete(senior).where(inArray(senior.id, profiles));
        if (members.length)
          await db.delete(member).where(inArray(member.id, members));
      } finally {
        await app?.close();
        vi.unstubAllEnvs();
      }
    });
    it('세 경로의 인증·역할과 제안 소유권을 확인한다', async () => {
      const a = await persona(),
        b = await persona(),
        other = await persona('BUSINESS'),
        id = await fixture(a.id);
      for (const [method, path, doc] of [
        ['get', home, home],
        ['get', base + id, base + '{offerId}'],
        ['put', base + id + '/response', base + '{offerId}/response'],
      ] as const) {
        documented(doc, method, await http()[method](path).expect(401));
        documented(
          doc,
          method,
          await http()[method](path).set('Cookie', other.cookie).expect(403),
        );
        if (path !== home)
          documented(
            doc,
            method,
            await http()[method](path).set('Cookie', b.cookie).expect(404),
          );
      }
    });
    it('초기 프로필·심사·선발을 구분하고 승인 대기와 미발송 취소를 숨긴다', async () => {
      const a = await persona();
      for (const [applicationStatus, state] of [
        ['NOT_APPLIED', 'PROFILE'],
        ['RECEIVED', 'UNDER_REVIEW'],
        ['SCREENING', 'UNDER_REVIEW'],
        ['SELECTED', 'PROFILE'],
      ] as const) {
        await db
          .update(senior)
          .set({ applicationStatus })
          .where(eq(senior.id, a.id));
        const res = await get(home, a.cookie).expect(200);
        documented(home, 'get', res);
        expect(res.body).toMatchObject({
          homeState: state,
          offer: null,
          applicationStatus,
        });
      }
      for (const status of ['DRAFT', 'PENDING_APPROVAL', 'CANCELED'] as const) {
        const id = await fixture(a.id, status, false);
        await get(base + id, a.cookie).expect(404);
        await put(id, a.cookie, 'hidden', accept).expect(404);
        expect((await get(home, a.cookie)).body.offer).toBeNull();
      }
    });
    it('과거 발송 건의 조건 확인과 키를 검증하고 동시 재시도는 같은 수락 결과를 반환한다', async () => {
      const a = await persona(),
        id = await fixture(a.id);
      const detail = await get(base + id, a.cookie).expect(200);
      documented(base + '{offerId}', 'get', detail);
      expect(detail.body.jobSnapshot).toBeNull();
      await db
        .update(offers)
        .set({
          jobSnapshot: {
            title: '발송 당시 이름',
            payType: 'MONTHLY',
            workDays: ['MON'],
            payAmount: '15000',
            privateNote: '기관 내부',
          },
        })
        .where(eq(offers.id, id));
      const before = await get(home, a.cookie).expect(200);
      documented(home, 'get', before);
      expect(before.body.offer.title).toBe('발송 당시 이름');
      expect(before.body.offer.jobSnapshot.payAmount).toBe(15000);
      expect(before.body.offer.jobSnapshot).not.toHaveProperty('privateNote');
      const remaining = await seats();
      for (const invalid of [
        { decision: 'ACCEPT' },
        { decision: 'ACCEPT', conditionsRead: false },
        { decision: 'REJECT', rejectReason: '  ' },
        { decision: 'REJECT', rejectReason: '가'.repeat(256) },
      ]) {
        documented(
          base + '{offerId}/response',
          'put',
          await put(id, a.cookie, 'invalid', invalid).expect(422),
        );
      }
      await put(id, a.cookie, '', accept).expect(422);
      const [first, again] = await Promise.all([
        put(id, a.cookie, 'accept', accept).expect(200),
        put(id, a.cookie, 'accept', accept).expect(200),
      ]);
      documented(base + '{offerId}/response', 'put', first);
      expect(again.body).toEqual(first.body);
      expect(first.body).toMatchObject({
        status: 'ACCEPTED',
        assignmentStatus: 'CONFIRMED',
      });
      expect((await get(home, a.cookie)).body.homeState).toBe('CONFIRMED');
      expect(await seats()).toBe(remaining);
      expect(
        (await put(id, a.cookie, 'accept', reject).expect(409)).body.code,
      ).toBe('IDEMPOTENCY_KEY_CONFLICT');
      expect(
        (await put(id, a.cookie, 'reject', reject).expect(409)).body.code,
      ).toBe('OFFER_ALREADY_CLOSED');
    });
    it('거절은 한 자리만 반환하고 이후 다른 제안을 받아도 최초 응답을 재생한다', async () => {
      const a = await persona(),
        id = await fixture(a.id);
      const before = await seats();
      const result = await put(id, a.cookie, 'reject', reject).expect(200);
      expect(result.body).toMatchObject({
        status: 'REJECTED',
        assignmentStatus: 'UNASSIGNED',
      });
      expect((await get(base + id, a.cookie)).body.rejectReason).toBe(
        reject.rejectReason,
      );
      const [saved] = await db
        .select({ code: offers.rejectReason, note: offers.rejectReasonNote })
        .from(offers)
        .where(eq(offers.id, id));
      expect(saved).toEqual({ code: 'OTHER', note: reject.rejectReason });
      expect(await seats()).toBe(before + 1);
      const next = await fixture(a.id);
      expect(
        (await put(id, a.cookie, 'reject', reject).expect(200)).body,
      ).toEqual(result.body);
      expect((await get(home, a.cookie)).body.offer.id).toBe(String(next));
    });
    it.each([
      'WORK_CONTENT',
      'COMMUTE',
      'SCHEDULE',
      'PERFORMANCE',
      'NO_LONGER_WILLING',
      'OTHER',
    ])('선택한 거절 코드 %s를 저장하고 같은 값으로 조회한다', async (code) => {
      const a = await persona(),
        id = await fixture(a.id);
      const payload = { decision: 'REJECT', rejectReason: code };
      const first = await put(id, a.cookie, 'code', payload).expect(200);
      expect(
        (await put(id, a.cookie, 'code', payload).expect(200)).body,
      ).toEqual(first.body);
      expect(
        (await put(id, a.cookie, 'code', reject).expect(409)).body.code,
      ).toBe('IDEMPOTENCY_KEY_CONFLICT');
      const detail = await get(base + id, a.cookie).expect(200);
      documented(base + '{offerId}', 'get', detail);
      expect(detail.body.rejectReason).toBe(code);
      const [saved] = await db
        .select({ code: offers.rejectReason, note: offers.rejectReasonNote })
        .from(offers)
        .where(eq(offers.id, id));
      expect(saved).toEqual({ code, note: null });
    });
    it('수락과 거절이 경합해도 제안과 프로필에 같은 승자를 기록한다', async () => {
      const a = await persona(),
        id = await fixture(a.id);
      const results = await Promise.all([
        put(id, a.cookie, 'a', accept),
        put(id, a.cookie, 'b', reject),
      ]);
      expect(
        results.map((r) => r.status).sort((left, right) => left - right),
      ).toEqual([200, 409]);
      const winner = results.find((r) => r.status === 200)!.body;
      expect((await get(base + id, a.cookie)).body.status).toBe(winner.status);
      expect((await get(home, a.cookie)).body.assignmentStatus).toBe(
        winner.assignmentStatus,
      );
    });
    it('기관의 조건부 종료와 시니어 수락 중 하나만 커밋한다', async () => {
      const a = await persona(),
        id = await fixture(a.id);
      const close = () =>
        db.transaction(async (tx) => {
          await tx
            .select({ id: senior.id })
            .from(senior)
            .where(eq(senior.id, a.id))
            .for('update');
          const [changed] = await tx
            .update(offers)
            .set({ status: 'CANCELED' })
            .where(and(eq(offers.id, id), eq(offers.status, 'PROPOSED')));
          if (changed.affectedRows)
            await tx
              .update(senior)
              .set({ assignmentStatus: 'UNASSIGNED' })
              .where(eq(senior.id, a.id));
          return changed.affectedRows;
        });
      const [n, response] = await Promise.all([
        close(),
        put(id, a.cookie, 'yes', accept),
      ]);
      expect(response.status).toBe(n ? 409 : 200);
      if (n) expect(response.body.code).toBe('OFFER_ALREADY_CLOSED');
      expect((await get(base + id, a.cookie)).body.status).toBe(
        n ? 'CANCELED' : 'ACCEPTED',
      );
      expect((await get(home, a.cookie)).body.assignmentStatus).toBe(
        n ? 'UNASSIGNED' : 'CONFIRMED',
      );
    });
  },
);
