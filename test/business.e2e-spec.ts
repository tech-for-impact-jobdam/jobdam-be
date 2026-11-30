import type { INestApplication } from '@nestjs/common';
import type { ResponseObject, SchemaObject } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { randomInt, randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { digest, token } from '../src/auth/tokens.js';
import { DRIZZLE, type Database } from '../src/db/database.tokens.js';
import {
  businessInquiry,
  businessProfile,
  member,
  organization,
  profileItem,
  region,
  seniorExperience,
  seniorProfile,
  seniorProfileAnswer,
  seniorRegion,
  sessions,
} from '../src/db/schema.js';
import { createApiDocument } from '../src/swagger.js';

const me = '/v1/business/me',
  list = '/v1/public/talents',
  detail = list + '/{publicId}',
  inquiries = '/v1/business/inquiries';
const phone = () => '010' + String(randomInt(100_000_000)).padStart(8, '0');
const marker = '현장' + randomUUID().slice(0, 6);
const privateName = '비공개이름' + randomUUID().slice(0, 5);
const payload = { content: '오전 안내', contactConsent: true };
function matches(schema: SchemaObject, value: unknown) {
  if (value === null) {
    expect(schema.nullable).toBe(true);
    return;
  }
  if (schema.type === 'array') {
    expect(Array.isArray(value)).toBe(true);
    for (const item of value as unknown[])
      matches(schema.items as SchemaObject, item);
  } else if (schema.type === 'object') {
    expect(value).toBeTypeOf('object');
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) expect(record).toHaveProperty(key);
    for (const [key, item] of Object.entries(record)) {
      const child = schema.properties?.[key];
      if (child) matches(child as SchemaObject, item);
      else expect(schema.additionalProperties).not.toBe(false);
    }
  } else expect(typeof value).toBe(schema.type);
  if (schema.enum) expect(schema.enum).toContain(value);
  if (schema.format === 'date-time')
    expect(new Date(value as string).toISOString()).toBe(value);
}

describe.skipIf(process.env.BUSINESS_MYSQL_TEST !== '1')(
  '수요처 API (MySQL)',
  () => {
    let app: INestApplication,
      db: Database,
      paths: ReturnType<typeof createApiDocument>['paths'];
    let approved: string,
      unapproved: string,
      senior: string,
      companyId: number,
      orgId: number;
    let talent: typeof seniorProfile.$inferSelect,
      unassigned: typeof seniorProfile.$inferSelect;
    const http = () => request(app.getHttpServer());
    const get = (url: string, cookie = approved) =>
      http().get(url).set('Cookie', cookie);
    const submit = (
      body: object,
      key: string = randomUUID(),
      cookie = approved,
    ) =>
      http()
        .post(inquiries)
        .set('Cookie', cookie)
        .set('Idempotency-Key', key)
        .send(body);
    function documented(
      path: string,
      method: 'get' | 'post',
      res: request.Response,
    ) {
      const op = paths[path][method]!;
      expect(op.security).toEqual([{ cookie: [] }]);
      const response = op.responses[res.status] as ResponseObject;
      matches(
        response.content!['application/json'].schema as SchemaObject,
        res.body,
      );
    }
    async function user(role: 'BUSINESS' | 'SENIOR', approvedAt: Date | null) {
      const [m] = await db
        .insert(member)
        .values({
          role,
          name: '예시 담당자',
          phone: phone(),
          termsAgreedAt: new Date(),
          privacyAgreedAt: new Date(),
        })
        .$returningId();
      let id = 0;
      if (role === 'BUSINESS') {
        const [p] = await db
          .insert(businessProfile)
          .values({ memberId: m.id, companyName: '예시 기업', approvedAt })
          .$returningId();
        id = p.id;
      }
      const key = token();
      await db
        .insert(sessions)
        .values({ tokenHash: digest(key), memberId: m.id });
      return { cookie: '__Host-jobdam_session=' + key, id };
    }
    async function profile(org: number | null, isPublic: boolean) {
      const [p] = await db
        .insert(seniorProfile)
        .values({
          name: privateName,
          phone: phone(),
          isPublic,
          organizationId: org,
          address: '비밀로 77',
          addressDetail: '숨김동 205호',
          regionAny: org === null,
        })
        .$returningId();
      const [row] = await db
        .select()
        .from(seniorProfile)
        .where(eq(seniorProfile.id, p.id));
      await db.insert(seniorExperience).values({
        seniorProfileId: p.id,
        experienceType: 'CAREER',
        title: marker,
        skills:
          '방문객 응대,이메일@example.org,' + row.phone + ',' + privateName,
        description: '인터뷰원문비밀',
        fileUrl: 'https://private.example/evidence',
      });
      return row;
    }
    beforeAll(async () => {
      if (process.env.DB_NAME !== 'jobdam_auth_test')
        throw Error('전용 임시 MySQL이 필요합니다.');
      const mod = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = mod.createNestApplication();
      await app.init();
      db = app.get(DRIZZLE);
      paths = createApiDocument(app).paths;
      const business = await user('BUSINESS', new Date());
      approved = business.cookie;
      companyId = business.id;
      unapproved = (await user('BUSINESS', null)).cookie;
      senior = (await user('SENIOR', null)).cookie;
      const [org] = await db
        .insert(organization)
        .values({ name: '예시클럽' + randomUUID() })
        .$returningId();
      orgId = org.id;
      talent = await profile(orgId, true);
      unassigned = await profile(null, true);
      await profile(orgId, false);
      const questions = await db
        .select()
        .from(profileItem)
        .where(
          inArray(profileItem.code, [
            'PREF_TASK_GUIDE',
            'WORK_SLOT_MORNING',
            'WORK_SLOT_EVENING',
          ]),
        );
      await db.insert(seniorProfileAnswer).values(
        questions.map((q) => ({
          seniorProfileId: talent.id,
          profileItemId: q.id,
          level: q.code === 'WORK_SLOT_EVENING' ? 0 : 1,
        })),
      );
      const [r] = await db
        .insert(region)
        .values({
          sido: '대전광역시',
          sigungu: '중구',
          dong: randomUUID().slice(0, 12),
        })
        .$returningId();
      await db
        .insert(seniorRegion)
        .values({ seniorProfileId: talent.id, regionId: r.id });
    });
    afterAll(async () => {
      if (app) await app.close();
    });
    it('세션·역할 요건을 경로별로 적용하고 승인 없이 열람한다', async () => {
      for (const [path, template] of [
        [me, me],
        [list, list],
        [list + '/' + talent.publicId, detail],
        [inquiries, inquiries],
      ]) {
        const method = path === inquiries ? 'post' : 'get';
        for (const [cookie, status] of [
          ['', 401],
          [senior, 403],
          // 승인 시각이 없는 수요처도 열람한다. 빈 문의 본문은 검증에서 걸린다.
          [unapproved, path === inquiries ? 422 : 200],
        ] as const) {
          const res = await http()
            [method](path)
            .set('Cookie', cookie)
            .expect(status);
          documented(template, method, res);
        }
      }
      const res = await get(me).expect(200);
      documented(me, 'get', res);
      expect(res.body).toMatchObject({
        name: '예시 담당자',
        companyName: '예시 기업',
        email: null,
        consents: { terms: true, privacy: true, marketing: false },
      });
    });
    it('공개 필드만 검색·페이지화하고 같은 ID로 상세를 반환한다', async () => {
      const first = await get(list).query({ q: marker, limit: 1 }).expect(200);
      documented(list, 'get', first);
      const second = await get(list)
        .query({ q: marker, limit: 1, cursor: first.body.nextCursor })
        .expect(200);
      expect(second.body.nextCursor).toBeNull();
      const cards = [...first.body.items, ...second.body.items];
      expect(new Set(cards.map((c) => c.publicId))).toEqual(
        new Set([talent.publicId, unassigned.publicId]),
      );
      const card = cards.find((c) => c.publicId === talent.publicId);
      const one = await get(list + '/' + card.publicId).expect(200);
      documented(detail, 'get', one);
      expect(one.body).toEqual(card);
      expect(card).toEqual({
        publicId: talent.publicId,
        careerSummary: marker,
        skills: ['방문객 응대'],
        wishes: {
          tasks: ['안내'],
          timeSlots: ['오전'],
          regions: ['대전광역시 중구'],
        },
      });
      expect(
        cards.find((c) => c.publicId === unassigned.publicId).wishes.regions,
      ).toEqual(['지역 무관']);
      for (const q of [
        privateName,
        talent.phone,
        '비밀로 77',
        '인터뷰원문비밀',
        'private.example',
        '이메일@example.org',
      ]) {
        expect((await get(list).query({ q }).expect(200)).body).toEqual({
          items: [],
          nextCursor: null,
        });
      }
      for (const q of [
        { limit: 0 },
        { limit: 101 },
        { cursor: 'invalid' },
        { cursor: first.body.nextCursor, q: '다른 검색' },
      ]) {
        documented(list, 'get', await get(list).query(q).expect(422));
      }
    });
    it('지정·일반 문의 연락처와 수신 FK, 최초 접수 결과를 보존한다', async () => {
      const key = randomUUID();
      const body = { ...payload, publicId: talent.publicId };
      const [first, retry] = await Promise.all([
        submit(body, key).expect(201),
        submit(body, key).expect(201),
      ]);
      expect(first.body).toEqual(retry.body);
      documented(inquiries, 'post', first);
      expect(first.body).toMatchObject({
        publicId: talent.publicId,
        inquiryType: 'TARGETED',
        status: 'RECEIVED',
      });
      const rows = await db
        .select()
        .from(businessInquiry)
        .where(eq(businessInquiry.requestKeyHash, digest(key)));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        businessProfileId: companyId,
        seniorProfileId: talent.id,
        organizationId: orgId,
        supportRequested: false,
        contactEmail: null,
        contactName: '예시 담당자',
        contactPhone: (await get(me)).body.phone,
        status: 'RECEIVED',
        readAt: null,
      });
      const conflict = await submit(
        { ...body, content: '다른 문의' },
        key,
      ).expect(409);
      documented(inquiries, 'post', conflict);
      expect(conflict.body.code).toBe('IDEMPOTENCY_KEY_CONFLICT');
      await db
        .update(businessInquiry)
        .set({ status: 'COMPLETED' })
        .where(eq(businessInquiry.id, rows[0].id));
      expect((await submit(body, key).expect(201)).body).toEqual(first.body);
      for (const general of [
        payload,
        { ...payload, publicId: null, supportRequested: false },
      ]) {
        const result = await submit(general).expect(201);
        documented(inquiries, 'post', result);
        expect(result.body).toMatchObject({
          inquiryType: 'GENERAL',
          publicId: null,
          status: 'RECEIVED',
        });
        const [row] = await db
          .select()
          .from(businessInquiry)
          .where(eq(businessInquiry.id, Number(result.body.id)));
        expect(row).toMatchObject({
          organizationId: null,
          seniorProfileId: null,
          supportRequested: true,
          readAt: null,
        });
      }
      const other = (await user('BUSINESS', new Date())).cookie;
      expect((await submit(body, key, other).expect(201)).body.id).not.toBe(
        first.body.id,
      );
    });
    it('연락처 동의·키·수신 기관을 확인하고 실패 요청을 저장하지 않는다', async () => {
      const key = randomUUID();
      for (const body of [
        { content: '문의' },
        { ...payload, contactConsent: false },
        { ...payload, contactConsent: 'true' },
        { ...payload, content: ' ' },
        { ...payload, supportRequested: 'yes' },
      ]) {
        const res = await submit(body, key).expect(422);
        documented(inquiries, 'post', res);
        expect(res.body.code).toBe('VALIDATION_ERROR');
      }
      await http()
        .post(inquiries)
        .set('Cookie', approved)
        .send(payload)
        .expect(422);
      const missing = await submit(
        { ...payload, publicId: unassigned.publicId },
        key,
      ).expect(409);
      expect(missing.body.code).toBe('NO_RECEIVING_ORG');
      expect(
        await db
          .select()
          .from(businessInquiry)
          .where(eq(businessInquiry.requestKeyHash, digest(key))),
      ).toHaveLength(0);
      await submit({ ...payload, supportRequested: true }, key).expect(201);
    });
    it('공개 철회·탈퇴 후 기존 ID로 상세와 신규 지정 문의를 차단한다', async () => {
      const target = await profile(orgId, true);
      const key = randomUUID();
      const body = { ...payload, publicId: target.publicId };
      const first = await submit(body, key).expect(201);
      await db
        .update(seniorProfile)
        .set({ isPublic: false })
        .where(eq(seniorProfile.id, target.id));
      expect(
        (await get(list).query({ q: marker })).body.items.map(
          (p: { publicId: string }) => p.publicId,
        ),
      ).not.toContain(target.publicId);
      const denied = async () => {
        const res = await get(list + '/' + target.publicId).expect(404);
        expect(res.body.code).toBe('TALENT_NOT_AVAILABLE');
        documented(detail, 'get', res);
        expect((await submit(body).expect(404)).body.code).toBe(
          'TALENT_NOT_AVAILABLE',
        );
      };
      await denied();
      await db.delete(seniorProfile).where(eq(seniorProfile.id, target.id));
      await denied();
      expect((await submit(body, key).expect(201)).body).toEqual(first.body);
      const [row] = await db
        .select()
        .from(businessInquiry)
        .where(eq(businessInquiry.id, Number(first.body.id)));
      expect(row).toMatchObject({
        seniorProfileId: null,
        organizationId: orgId,
      });
    });
  },
);
