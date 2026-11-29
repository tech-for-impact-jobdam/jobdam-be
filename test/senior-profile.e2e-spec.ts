import { randomInt } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { ResponseObject, SchemaObject } from '@nestjs/swagger';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { SessionService } from '../src/auth/session.service.js';
import { DRIZZLE, type Database } from '../src/db/database.tokens.js';
import type { MemberRole } from '../src/db/enums.js';
import { consentEvent, member, seniorProfile } from '../src/db/schema.js';
import { createApiDocument } from '../src/swagger.js';
import { matches } from './match-openapi-schema.js';

const me = '/v1/seniors/me';
type Method = 'get' | 'put' | 'patch' | 'post' | 'delete';

describe.skipIf(process.env.SENIOR_PROFILE_MYSQL_TEST !== '1')(
  '시니어 프로필 입력 (MySQL)',
  () => {
    let app: INestApplication,
      db: Database,
      paths: ReturnType<typeof createApiDocument>['paths'];
    const members: number[] = [];
    const http = () => request(app.getHttpServer());

    async function persona(role: MemberRole = 'SENIOR', withProfile = true) {
      const phone = '00097' + randomInt(10000000, 99999999);
      const now = new Date();
      const [m] = await db
        .insert(member)
        .values({ phone, role, termsAgreedAt: now, privacyAgreedAt: now })
        .$returningId();
      members.push(m.id);
      const cookie =
        '__Host-jobdam_session=' +
        (await db.transaction((tx) => app.get(SessionService).issue(tx, m.id)));
      if (role === 'SENIOR' && withProfile)
        await db
          .insert(seniorProfile)
          .values({ memberId: m.id, name: '예시', phone });
      return { cookie, memberId: m.id, phone };
    }

    /** 실제 응답을 OpenAPI 문서의 상태 코드·스키마와 대조한다. */
    function documented(path: string, method: Method, res: request.Response) {
      const op = paths[path][method]!;
      expect(op.security).toEqual([{ cookie: [] }]);
      const response = op.responses[res.status] as ResponseObject;
      expect(response, `${method} ${path} ${res.status}`).toBeDefined();
      const schema = response.content!['application/json']
        .schema as SchemaObject;
      matches(schema, res.body);
      if (res.status < 300) matches(schema, schema.example);
    }
    const call = (
      method: Method,
      path: string,
      cookie: string,
      body?: object,
    ) => {
      const req = http()[method](path).set('Cookie', cookie);
      return body === undefined ? req : req.send(body);
    };
    const fieldOf = (res: request.Response) =>
      res.body.details.fieldErrors[0].field as string;

    beforeAll(async () => {
      if (
        process.env.DB_NAME !== 'jobdam_senior_profile_qa' ||
        !['localhost', '127.0.0.1'].includes(process.env.DB_HOST ?? '')
      )
        throw new Error('Use isolated local jobdam_senior_profile_qa');
      vi.stubEnv('JOBDAM_DEPLOY_ENV', 'local');
      app = (
        await Test.createTestingModule({ imports: [AppModule] }).compile()
      ).createNestApplication();
      await app.init();
      db = app.get(DRIZZLE);
      paths = createApiDocument(app).paths;
    });
    afterAll(async () => {
      try {
        if (members.length)
          await db.delete(member).where(inArray(member.id, members));
      } finally {
        await app?.close();
        vi.unstubAllEnvs();
      }
    });

    it('serves reference data to seniors only', async () => {
      await http().get('/v1/profile-questions').expect(401);
      const staff = await persona('ORG_STAFF');
      await call('get', '/v1/profile-questions', staff.cookie).expect(403);
      await call('get', '/v1/regions', staff.cookie).expect(403);
      const { cookie } = await persona();
      const questions = await call(
        'get',
        '/v1/profile-questions',
        cookie,
      ).expect(200);
      documented('/v1/profile-questions', 'get', questions);
      const fields = questions.body.fields as {
        code: string;
        questions: {
          items: { code: string; label: string; hasText: boolean }[];
        }[];
      }[];
      expect(fields).toHaveLength(23);
      const items = fields.flatMap((f) => f.questions.flatMap((q) => q.items));
      expect(items).toHaveLength(85);
      expect(items.some((item) => item.label.includes('text_value'))).toBe(
        false,
      );
      expect(items.filter((item) => item.hasText).map((i) => i.code)).toEqual([
        'COMM_SERVICE_EXPERIENCE',
        'COLLAB_EXPERIENCE',
        'TOOL_OTHER',
        'ENV_OTHER',
      ]);
      expect(fields.find((f) => f.code === 'WORK_REGION')!.questions).toEqual(
        [],
      );
      const regions = await call('get', '/v1/regions', cookie).expect(200);
      documented('/v1/regions', 'get', regions);
      expect(regions.body.regions.length).toBeGreaterThanOrEqual(5);
    });

    it('rejects other roles with 403 before reading the body', async () => {
      const { cookie } = await persona('BUSINESS');
      const res = await call('put', me + '/answers', cookie, {}).expect(403);
      expect(res.body.code).toBe('FORBIDDEN');
      await call('get', me + '/profile', cookie).expect(403);
    });

    it('saves the profile step by step and recomputes completeness', async () => {
      const { cookie, memberId } = await persona();
      const empty = await call('get', me + '/profile', cookie).expect(200);
      documented(me + '/profile', 'get', empty);
      // 필수 기본정보 3 + 필수 문항 16 = 19칸, 아무것도 안 채웠으면 0%
      expect(empty.body.completeness).toMatchObject({
        isComplete: false,
        percent: 0,
        requiredCount: 19,
        completedCount: 0,
      });
      expect(empty.body.completeness.missingBasicInfo).toEqual([
        'birthDate',
        'address',
        'programType',
      ]);
      expect(empty.body.completeness.missingFields).toContain('WORK_REGION');

      // 기본정보
      const future = await call('patch', me + '/basic-info', cookie, {
        birthDate: '2999-01-01',
      }).expect(422);
      expect(fieldOf(future)).toBe('birthDate');
      const basic = await call('patch', me + '/basic-info', cookie, {
        name: '  김영숙 ',
        birthDate: '1955-03-02',
        address: '대전광역시 중구 중앙로 100',
        addressDetail: '   ',
        programType: 'PUBLIC_SERVICE',
        emergencyContactPhone: '010-9876-5432',
        hasPriorParticipation: false,
        priorParticipationNote: '무시됨',
      }).expect(200);
      documented(me + '/basic-info', 'patch', basic);
      expect(basic.body.basicInfo).toMatchObject({
        name: '김영숙',
        addressDetail: null,
        emergencyContactPhone: '01098765432',
        priorParticipationNote: null,
      });
      expect(basic.body.completeness.missingBasicInfo).toEqual([]);
      // 기본정보 3칸을 채우면 3/19 = 15%
      expect(basic.body.completeness).toMatchObject({
        completedCount: 3,
        percent: 15,
      });
      const [account] = await db
        .select({ name: member.name })
        .from(member)
        .where(eq(member.id, memberId));
      expect(account.name).toBe('김영숙');
      // 프로필이 있으면 빈 본문은 아무것도 바꾸지 않고 200
      const noop = await call('patch', me + '/basic-info', cookie, {}).expect(
        200,
      );
      expect(noop.body.basicInfo).toEqual(basic.body.basicInfo);

      // AI 동의 전 인터뷰 저장은 거부
      const interview = {
        questionCode: 'ROLE',
        inputMode: 'TEXT',
        rawText: '학교 급식실에서 일했어요.',
      };
      const blocked = await call(
        'post',
        me + '/interviews',
        cookie,
        interview,
      ).expect(403);
      documented(me + '/interviews', 'post', blocked);
      expect(blocked.body.code).toBe('CONSENT_REQUIRED');

      // 동의
      const agreed = await call('put', me + '/consents', cookie, {
        aiProcessing: true,
        publicProfile: true,
      }).expect(200);
      documented(me + '/consents', 'put', agreed);
      const again = await call('put', me + '/consents', cookie, {
        aiProcessing: true,
        optionalInfo: false,
      }).expect(200);
      expect(again.body.consents.aiProcessing).toEqual(
        agreed.body.consents.aiProcessing,
      );
      expect(again.body.consents.publicProfile.agreed).toBe(true);
      const kept = await call('put', me + '/consents', cookie, {}).expect(200);
      expect(kept.body.consents).toEqual(again.body.consents);
      const events = await db
        .select()
        .from(consentEvent)
        .where(
          and(
            eq(consentEvent.memberId, memberId),
            eq(consentEvent.purpose, 'PUBLIC_PROFILE'),
          ),
        );
      expect(events).toHaveLength(1);

      // 지역
      const regionIds = (
        await call('get', '/v1/regions', cookie).expect(200)
      ).body.regions.map((r: { id: string }) => r.id);
      await call('put', me + '/regions', cookie, {
        regionAny: true,
        regionIds: [regionIds[0]],
      }).expect(422);
      await call('put', me + '/regions', cookie, {
        regionAny: false,
        regionIds: ['999999'],
      }).expect(422);
      const regions = await call('put', me + '/regions', cookie, {
        regionAny: false,
        regionIds: [regionIds[1], regionIds[0], regionIds[1]],
      }).expect(200);
      documented(me + '/regions', 'put', regions);
      expect(regions.body.workRegion.regionIds).toEqual(
        [regionIds[0], regionIds[1]].sort((a, b) => Number(a) - Number(b)),
      );
      expect(regions.body.completeness.missingFields).not.toContain(
        'WORK_REGION',
      );

      // 응답
      const partial = await call('put', me + '/answers', cookie, {
        answers: [{ itemCode: 'WORK_SLOT_MORNING', level: 1 }],
      }).expect(422);
      expect(fieldOf(partial)).toBe('answers');
      const range = await call('put', me + '/answers', cookie, {
        answers: [{ itemCode: 'WALK_STAIRS', level: 2 }],
      }).expect(422);
      expect(fieldOf(range)).toBe('answers[0].level');
      const option = await call('put', me + '/answers', cookie, {
        answers: [{ itemCode: 'WALK_DURATION', level: 0 }],
      }).expect(422);
      expect(fieldOf(option)).toBe('answers[0].level');
      // textValue는 hasText가 아닌 항목에도 받는다 (명세 4.6).
      await call('put', me + '/answers', cookie, {
        answers: [{ itemCode: 'WALK_STAIRS', level: 1, textValue: '메모' }],
      }).expect(200);
      const text = await call('get', me + '/profile', cookie).expect(200);
      expect(
        text.body.answers.find(
          (a: { itemCode: string }) => a.itemCode === 'WALK_STAIRS',
        ),
      ).toMatchObject({ textValue: '메모' });
      await call('put', me + '/answers', cookie, {
        answers: [{ itemCode: 'NOPE', level: 1 }],
      }).expect(422);
      await call('put', me + '/answers', cookie, {
        answers: [{ itemCode: 'WALK_STAIRS', level: 1, source: 'ORG' }],
      }).expect(422);
      const saved = await call('put', me + '/answers', cookie, {
        answers: [
          { itemCode: 'WORK_SLOT_MORNING', level: 1 },
          { itemCode: 'WORK_SLOT_AFTERNOON', level: 0 },
          { itemCode: 'WORK_SLOT_EVENING', level: 0 },
          { itemCode: 'POSTURE_STANDING', level: 1 },
          { itemCode: 'POSTURE_STANDING_DURATION', level: 2 },
          {
            itemCode: 'COMM_SERVICE_EXPERIENCE',
            level: 0,
            textValue: '지워짐',
            source: 'INTERVIEW',
          },
        ],
      }).expect(200);
      documented(me + '/answers', 'put', saved);
      expect(saved.body.savedCount).toBe(6);
      expect(saved.body.completeness.missingFields).not.toContain(
        'WORK_SCHEDULE',
      );

      // 딸린 항목: 서기 불가로 바꾸면 지속시간 응답을 지우고 다시 받지 않는다.
      await call('put', me + '/answers', cookie, {
        answers: [{ itemCode: 'POSTURE_STANDING', level: 0 }],
      }).expect(200);
      const child = await call('put', me + '/answers', cookie, {
        answers: [{ itemCode: 'POSTURE_STANDING_DURATION', level: 1 }],
      }).expect(422);
      expect(fieldOf(child)).toBe('answers[0].itemCode');
      const profile = await call('get', me + '/profile', cookie).expect(200);
      documented(me + '/profile', 'get', profile);
      const codes = profile.body.answers.map(
        (a: { itemCode: string }) => a.itemCode,
      );
      expect(codes).toContain('POSTURE_STANDING');
      expect(codes).not.toContain('POSTURE_STANDING_DURATION');
      expect(
        profile.body.answers.find(
          (a: { itemCode: string }) => a.itemCode === 'COMM_SERVICE_EXPERIENCE',
        ),
      ).toMatchObject({ level: 0, textValue: null, source: 'INTERVIEW' });

      // 인터뷰
      const created = await call(
        'post',
        me + '/interviews',
        cookie,
        interview,
      ).expect(201);
      documented(me + '/interviews', 'post', created);
      const state = await call('get', me + '/interview', cookie).expect(200);
      documented(me + '/interview', 'get', state);
      expect(state.body).toMatchObject({ hasName: true, aiConsent: true });
      expect(state.body.speakingQuestions[0]).toEqual({
        questionCode: 'ROLE',
        answered: true,
        interviewId: created.body.id,
        extractStatus: 'PENDING',
      });
      // 요일 질문은 아직 응답이 없으므로 첫 번째 미응답 질문이다.
      expect(state.body.nextQuestionCode).toBe('WORK_DAYS');

      // 경험
      const wrongType = await call('post', me + '/experiences', cookie, {
        experiences: [
          { experienceType: 'LICENSE', title: '자격', periodRange: 'OVER_10Y' },
        ],
      }).expect(422);
      expect(fieldOf(wrongType)).toBe('experiences[0].periodRange');
      await call('post', me + '/experiences', cookie, {
        experiences: [
          { experienceType: 'CAREER', title: '조리', source: 'INTERVIEW' },
        ],
      }).expect(422);
      const added = await call('post', me + '/experiences', cookie, {
        experiences: [
          {
            experienceType: 'CAREER',
            title: '조리 보조',
            organizationName: '학교 급식실',
            periodRange: 'OVER_10Y',
            categoryItemCode: 'PREF_TASK_MEAL',
            source: 'INTERVIEW',
            interviewId: created.body.id,
          },
          {
            experienceType: 'LICENSE',
            title: '요양보호사 1급',
            acquiredYear: 2018,
          },
        ],
      }).expect(201);
      documented(me + '/experiences', 'post', added);
      expect(added.body.experiences[0]).toMatchObject({
        categoryItemCode: 'PREF_TASK_MEAL',
        interviewId: created.body.id,
        hasFile: false,
      });
      expect(added.body.completeness.missingFields).not.toContain('COMPETENCY');

      const list = await call(
        'get',
        me + '/experiences?type=LICENSE,CAREER',
        cookie,
      ).expect(200);
      documented(me + '/experiences', 'get', list);
      expect(
        list.body.experiences.map(
          (e: { experienceType: string }) => e.experienceType,
        ),
      ).toEqual(['CAREER', 'LICENSE']);
      await call('get', me + '/experiences?type=NOPE', cookie).expect(422);

      const careerId = added.body.experiences[0].id as string;
      const licenseId = added.body.experiences[1].id as string;
      await call('patch', `${me}/experiences/${licenseId}`, cookie, {
        periodRange: 'UNDER_3Y',
      }).expect(422);
      const patched = await call(
        'patch',
        `${me}/experiences/${careerId}`,
        cookie,
        { description: ' 재료 손질 ', categoryItemCode: null },
      ).expect(200);
      documented(me + '/experiences/{id}', 'patch', patched);
      const unchanged = await call(
        'patch',
        `${me}/experiences/${careerId}`,
        cookie,
        {},
      ).expect(200);
      expect(unchanged.body.experience).toEqual(patched.body.experience);
      expect(patched.body.experience).toMatchObject({
        description: '재료 손질',
        categoryItemCode: null,
        source: 'INTERVIEW',
      });

      // 다른 시니어는 내 경험과 인터뷰에 접근하지 못한다.
      const other = await persona();
      await call('patch', `${me}/experiences/${careerId}`, other.cookie, {
        title: '남의 것',
      }).expect(404);
      await call(
        'delete',
        `${me}/experiences/${careerId}`,
        other.cookie,
      ).expect(404);
      const foreign = await call('post', me + '/experiences', other.cookie, {
        experiences: [
          {
            experienceType: 'LIFE',
            title: '봉사',
            source: 'INTERVIEW',
            interviewId: created.body.id,
          },
        ],
      }).expect(422);
      expect(fieldOf(foreign)).toBe('experiences[0].interviewId');

      const removed = await call(
        'delete',
        `${me}/experiences/${careerId}`,
        cookie,
      ).expect(200);
      documented(me + '/experiences/{id}', 'delete', removed);
      expect(removed.body.completeness.missingFields).toContain('COMPETENCY');
      await call('delete', `${me}/experiences/${careerId}`, cookie).expect(404);
      await call('delete', `${me}/experiences/abc`, cookie).expect(404);
    });

    it('creates or links the profile on the first name save', async () => {
      const fresh = await persona('SENIOR', false);
      const empty = await call('get', me + '/profile', fresh.cookie).expect(
        200,
      );
      documented(me + '/profile', 'get', empty);
      expect(empty.body).toMatchObject({
        profileId: null,
        basicInfo: { name: null, phone: fresh.phone },
        answers: [],
      });
      const state = await call('get', me + '/interview', fresh.cookie).expect(
        200,
      );
      expect(state.body).toMatchObject({ hasName: false, aiConsent: false });

      const blocked = await call('put', me + '/answers', fresh.cookie, {
        answers: [{ itemCode: 'WALK_STAIRS', level: 1 }],
      }).expect(409);
      documented(me + '/answers', 'put', blocked);
      expect(blocked.body.code).toBe('PROFILE_NOT_CREATED');
      // 프로필이 없으면 빈 본문도 이름이 없으므로 409
      await call('patch', me + '/basic-info', fresh.cookie, {}).expect(409);
      await call('patch', me + '/basic-info', fresh.cookie, {
        address: '대전',
      }).expect(409);
      const created = await call('patch', me + '/basic-info', fresh.cookie, {
        name: '새 시니어',
      }).expect(200);
      expect(created.body.basicInfo.phone).toBe(fresh.phone);

      // 엑셀로 먼저 등록된 같은 번호의 미연결 행은 새로 만들지 않고 연결한다.
      const imported = await persona('SENIOR', false);
      const [row] = await db
        .insert(seniorProfile)
        .values({ name: '엑셀 등록', phone: imported.phone })
        .$returningId();
      const linked = await call('patch', me + '/basic-info', imported.cookie, {
        name: '본인 이름',
      }).expect(200);
      expect(linked.body.profileId).toBe(String(row.id));
    });
  },
);
