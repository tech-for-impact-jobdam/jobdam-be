import { randomInt } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { ResponseObject, SchemaObject } from '@nestjs/swagger';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { SessionService } from '../src/auth/session.service.js';
import { DRIZZLE, type Database } from '../src/db/database.tokens.js';
import type { MemberRole } from '../src/db/enums.js';
import {
  consentEvent,
  member,
  seniorInterview,
  seniorProfile,
} from '../src/db/schema.js';
import { ClovaOcrClient } from '../src/senior-profile/clova-ocr.client.js';
import {
  OpenAiClient,
  upstreamError,
  upstreamTimeout,
} from '../src/senior-profile/openai.client.js';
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
    // 실제 OpenAI를 부르지 않고 응답을 정해 둔다.
    const llm = { json: vi.fn(), transcribe: vi.fn() };
    // 실제 CLOVA를 부르지 않고, 사진은 임시 폴더에 저장한다.
    const ocr = { recognize: vi.fn() };
    const storageDir = mkdtempSync(join(tmpdir(), 'jobdam-evidence-'));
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
      vi.stubEnv('EVIDENCE_STORAGE_DIR', storageDir);
      app = (
        await Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(OpenAiClient)
          .useValue(llm)
          .overrideProvider(ClovaOcrClient)
          .useValue(ocr)
          .compile()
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
        rmSync(storageDir, { recursive: true, force: true });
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

    it('asks one follow-up and extracts candidates through the LLM', async () => {
      const { cookie } = await persona();
      const followUp = me + '/interview/follow-up';
      const extract = me + '/interviews/extract';
      const turn = {
        question: '예전에는 어떤 일을 하셨나요?',
        answer: '학교 급식실에서 일했어요',
      };

      // AI 동의 전에는 LLM을 부르지 않는다.
      for (const [path, body] of [
        [followUp, { questionCode: 'ROLE', turns: [turn] }],
        [extract, {}],
      ] as const) {
        const blocked = await call('post', path, cookie, body).expect(403);
        documented(path, 'post', blocked);
        expect(blocked.body.code).toBe('CONSENT_REQUIRED');
      }
      expect(llm.json).not.toHaveBeenCalled();
      await call('put', me + '/consents', cookie, {
        aiProcessing: true,
      }).expect(200);

      // 추가 질문
      llm.json.mockResolvedValueOnce({
        followUpQuestion: ' 무슨 일을 맡으셨어요? ',
      });
      const asked = await call('post', followUp, cookie, {
        questionCode: 'ROLE',
        turns: [turn],
      }).expect(200);
      documented(followUp, 'post', asked);
      expect(asked.body).toEqual({ followUpQuestion: '무슨 일을 맡으셨어요?' });
      const prompt = llm.json.mock.calls[0][0] as { user: string };
      expect(prompt.user).toContain('학교 급식실에서 일했어요');

      llm.json.mockClear();
      const done = await call('post', followUp, cookie, {
        questionCode: 'ROLE',
        turns: [turn, { question: '무슨 일을 맡으셨어요?', answer: '배식' }],
      }).expect(200);
      expect(done.body).toEqual({ followUpQuestion: null });
      expect(llm.json).not.toHaveBeenCalled();

      const invalid = await call('post', followUp, cookie, {
        questionCode: 'ROLE',
        turns: [turn, turn, turn],
      }).expect(422);
      documented(followUp, 'post', invalid);

      llm.json.mockRejectedValueOnce(upstreamTimeout());
      const late = await call('post', followUp, cookie, {
        questionCode: 'STORY',
        turns: [turn],
      }).expect(504);
      documented(followUp, 'post', late);
      expect(late.body.details).toEqual({ retryable: true });

      // 추출할 답변이 없으면 LLM을 부르지 않는다.
      llm.json.mockClear();
      const empty = await call('post', extract, cookie, {}).expect(200);
      documented(extract, 'post', empty);
      expect(empty.body).toEqual({
        interviews: [],
        candidates: { experiences: [], answers: [] },
      });
      expect(llm.json).not.toHaveBeenCalled();

      const answer = async (questionCode: string, rawText: string) =>
        (
          await call('post', me + '/interviews', cookie, {
            questionCode,
            inputMode: 'TEXT',
            rawText,
          }).expect(201)
        ).body.id as string;
      await answer('ROLE', '예전 답변');
      const role = await answer('ROLE', '학교 급식실에서 배식했어요');
      const story = await answer('STORY', '집에서 반찬을 자주 만들어요');

      // 형식을 벗어난 후보는 버리거나 null로 바꾼다.
      llm.json.mockResolvedValueOnce({
        experiences: [
          {
            interviewId: role,
            experienceType: 'CAREER',
            title: '조리 보조',
            organizationName: '학교 급식실',
            periodRange: 'OVER_10Y',
            description: '배식, 뒷정리',
            skills: null,
            categoryItemCode: 'PREF_TASK_MEAL',
          },
          {
            interviewId: '1',
            experienceType: 'CAREER',
            title: '남의 답변',
            organizationName: null,
            periodRange: null,
            description: null,
            skills: null,
            categoryItemCode: null,
          },
        ],
        answers: [
          { interviewId: story, itemCode: 'LIFE_EXP_COOKING' },
          { interviewId: story, itemCode: 'WALK_STAIRS' },
        ],
      });
      const extracted = await call('post', extract, cookie, {}).expect(200);
      documented(extract, 'post', extracted);
      // 질문별 최신 답변만 처리한다.
      expect(extracted.body.interviews).toEqual([
        { id: role, extractStatus: 'DONE' },
        { id: story, extractStatus: 'DONE' },
      ]);
      expect(extracted.body.candidates).toEqual({
        experiences: [
          {
            experienceType: 'CAREER',
            title: '조리 보조',
            organizationName: '학교 급식실',
            periodRange: 'OVER_10Y',
            description: '배식, 뒷정리',
            skills: null,
            categoryItemCode: 'PREF_TASK_MEAL',
            interviewId: role,
          },
        ],
        answers: [
          {
            itemCode: 'LIFE_EXP_COOKING',
            level: 1,
            textValue: null,
            interviewId: story,
          },
        ],
      });
      const state = await call('get', me + '/interview', cookie).expect(200);
      expect(
        state.body.speakingQuestions.map(
          (q: { extractStatus: string | null }) => q.extractStatus,
        ),
      ).toEqual(['DONE', 'DONE', null]);

      // 모두 DONE이면 다시 부르지 않는다.
      llm.json.mockClear();
      const again = await call('post', extract, cookie).expect(200);
      expect(again.body.interviews).toEqual([]);
      expect(llm.json).not.toHaveBeenCalled();

      // 남의 인터뷰 ID가 섞이면 404
      const other = await persona();
      await call('put', me + '/consents', other.cookie, {
        aiProcessing: true,
      }).expect(200);
      const foreign = await call('post', extract, other.cookie, {
        interviewIds: [role],
      }).expect(404);
      documented(extract, 'post', foreign);

      // ID를 지정하면 DONE도 다시 추출하고, 실패하면 FAILED로 남긴다.
      llm.json.mockRejectedValueOnce(upstreamError());
      const failed = await call('post', extract, cookie, {
        interviewIds: [role],
      }).expect(502);
      documented(extract, 'post', failed);
      expect(failed.body).toMatchObject({
        code: 'UPSTREAM_ERROR',
        details: { retryable: true },
      });
      const [row] = await db
        .select({ extractStatus: seniorInterview.extractStatus })
        .from(seniorInterview)
        .where(eq(seniorInterview.id, Number(role)));
      expect(row.extractStatus).toBe('FAILED');

      const duplicated = await call('post', extract, cookie, {
        interviewIds: [role, role],
      }).expect(422);
      documented(extract, 'post', duplicated);
    });

    it('transcribes a spoken answer without storing it', async () => {
      const { cookie } = await persona();
      const path = me + '/interview/transcribe';
      const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86]);
      const send = (
        file: Buffer | null,
        fields: Record<string, string> = {},
        who = cookie,
      ) => {
        let req = http().post(path).set('Cookie', who);
        for (const [key, value] of Object.entries(fields))
          req = req.field(key, value);
        return file
          ? req.attach('file', file, { filename: 'answer.webm' })
          : req;
      };

      // AI 동의 전에는 OpenAI를 부르지 않는다.
      const blocked = await send(webm).expect(403);
      documented(path, 'post', blocked);
      expect(blocked.body.code).toBe('CONSENT_REQUIRED');
      await call('put', me + '/consents', cookie, {
        aiProcessing: true,
      }).expect(200);

      // 입력·형식·크기 오류
      const noFile = await send(null, { questionCode: 'ROLE' }).expect(422);
      documented(path, 'post', noFile);
      expect(fieldOf(noFile)).toBe('file');
      const badCode = await send(webm, { questionCode: 'HOBBY' }).expect(422);
      documented(path, 'post', badCode);
      expect(fieldOf(badCode)).toBe('questionCode');
      const pdf = await send(Buffer.from('%PDF-1.7')).expect(415);
      documented(path, 'post', pdf);
      expect(pdf.body.code).toBe('UNSUPPORTED_FILE_TYPE');
      const big = await send(
        Buffer.concat([webm, Buffer.alloc(10 * 1024 * 1024)]),
      ).expect(413);
      documented(path, 'post', big);
      expect(big.body.code).toBe('FILE_TOO_LARGE');
      expect(llm.transcribe).not.toHaveBeenCalled();

      // 정상 변환: 질문 문구를 prompt로 넘기고 결과를 그대로 돌려준다.
      const example = paths[path].post!.responses['200'] as ResponseObject;
      const expected = (
        example.content!['application/json'].schema as SchemaObject
      ).example as { text: string };
      llm.transcribe.mockResolvedValueOnce(expected.text);
      const ok = await send(webm, { questionCode: 'ROLE' }).expect(200);
      documented(path, 'post', ok);
      expect(ok.body).toEqual(expected);
      expect(ok.headers['cache-control']).toBe('no-store');
      expect(llm.transcribe).toHaveBeenCalledWith(webm, 'audio/webm', {
        prompt: '예전에는 어떤 일을 하셨나요?',
        timeoutMs: 30_000,
      });

      // 말소리가 없으면 빈 문자열, questionCode 없이도 된다.
      llm.transcribe.mockResolvedValueOnce('');
      const silent = await send(webm).expect(200);
      documented(path, 'post', silent);
      expect(silent.body).toEqual({ text: '' });
      expect(llm.transcribe).toHaveBeenLastCalledWith(webm, 'audio/webm', {
        prompt: undefined,
        timeoutMs: 30_000,
      });

      // 업스트림 실패는 다시 시도할 수 있다고 알린다.
      llm.transcribe.mockRejectedValueOnce(upstreamError());
      const failed = await send(webm).expect(502);
      documented(path, 'post', failed);
      expect(failed.body).toMatchObject({
        code: 'UPSTREAM_ERROR',
        details: { retryable: true },
      });
      llm.transcribe.mockRejectedValueOnce(upstreamTimeout());
      const late = await send(webm).expect(504);
      documented(path, 'post', late);
      expect(late.body.code).toBe('UPSTREAM_TIMEOUT');
    });

    it('uploads evidence, runs OCR and attaches the photo to experiences', async () => {
      const { cookie, memberId } = await persona();
      const upload = me + '/evidence-files';
      const png = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from('png-body-' + memberId),
      ]);
      const webp = Buffer.from('RIFF\0\0\0\0WEBPVP8 body', 'latin1');
      const send = (
        file: Buffer | null,
        fields: Record<string, string> = { docType: 'LICENSE' },
        who = cookie,
      ) => {
        let req = http().post(upload).set('Cookie', who);
        for (const [key, value] of Object.entries(fields))
          req = req.field(key, value);
        return file ? req.attach('file', file, { filename: 'photo.jpg' }) : req;
      };
      const stored = (fileKey: string) =>
        join(storageDir, String(memberId), `${fileKey}.bin`);

      // 형식·크기·입력 오류
      const pdf = await send(Buffer.from('%PDF-1.7')).expect(415);
      documented(upload, 'post', pdf);
      expect(pdf.body.code).toBe('UNSUPPORTED_FILE_TYPE');
      const noFile = await send(null).expect(422);
      documented(upload, 'post', noFile);
      expect(fieldOf(noFile)).toBe('file');
      expect(fieldOf(await send(png, { docType: 'DIPLOMA' }).expect(422))).toBe(
        'docType',
      );
      const big = await send(
        Buffer.concat([png, Buffer.alloc(10 * 1024 * 1024)]),
      ).expect(413);
      documented(upload, 'post', big);
      expect(big.body.code).toBe('FILE_TOO_LARGE');
      expect(ocr.recognize).not.toHaveBeenCalled();

      // 업로드와 OCR 후보
      ocr.recognize.mockResolvedValueOnce([
        { text: '요양보호사 1급 자격증', confidence: 0.99 },
        { text: '취득일 2018년 5월 10일', confidence: 0.6 },
        { text: '대전광역시장', confidence: 0.95 },
      ]);
      const first = await send(png).expect(201);
      documented(upload, 'post', first);
      expect(first.body.fileKey).toMatch(/^ev_[0-9a-f]{32}$/);
      expect(first.body.ocr).toEqual({
        status: 'DONE',
        candidate: {
          experienceType: 'LICENSE',
          title: '요양보호사 1급',
          organizationName: '대전광역시장',
          acquiredYear: 2018,
          periodNote: null,
        },
        lowConfidenceFields: ['acquiredYear'],
        rawText: '요양보호사 1급 자격증\n취득일 2018년 5월 10일\n대전광역시장',
      });
      expect(ocr.recognize).toHaveBeenCalledWith(png, 'image/png');
      expect(readFileSync(stored(first.body.fileKey))).toEqual(png);

      // OCR이 실패해도 업로드는 성공, ocr=false면 건너뛴다.
      ocr.recognize.mockRejectedValueOnce(upstreamTimeout());
      const failed = await send(png).expect(201);
      expect(failed.body.ocr).toEqual({
        status: 'FAILED',
        candidate: null,
        lowConfidenceFields: [],
        rawText: null,
      });
      ocr.recognize.mockClear();
      const skipped = await send(png, {
        docType: 'CAREER',
        ocr: 'false',
      }).expect(201);
      expect(skipped.body.ocr.status).toBe('SKIPPED');
      // WEBP는 CLOVA가 받지 않으므로 부르지 않고 FAILED
      const photo = await send(webp, { docType: 'EDUCATION' }).expect(201);
      expect(photo.body.ocr.status).toBe('FAILED');
      expect(ocr.recognize).not.toHaveBeenCalled();

      // 재시도
      const retry = (fileKey: string, who = cookie) =>
        http().post(`${upload}/${fileKey}/ocr`).set('Cookie', who);
      const retryPath = upload + '/{fileKey}/ocr';
      ocr.recognize.mockResolvedValueOnce([
        { text: '경력증명서', confidence: 0.99 },
        { text: '직위: 조리원', confidence: 0.9 },
      ]);
      const again = await retry(skipped.body.fileKey).expect(200);
      documented(retryPath, 'post', again);
      expect(again.body.ocr.candidate).toMatchObject({
        experienceType: 'CAREER',
        title: '조리원',
      });
      ocr.recognize.mockRejectedValueOnce(upstreamError());
      const broken = await retry(skipped.body.fileKey).expect(502);
      documented(retryPath, 'post', broken);
      const webpRetry = await retry(photo.body.fileKey).expect(415);
      documented(retryPath, 'post', webpRetry);
      const other = await persona();
      const missing = await retry(first.body.fileKey, other.cookie).expect(404);
      documented(retryPath, 'post', missing);
      await retry('..%2F..%2Fetc').expect(404);
      await retry('not-a-key').expect(404);

      // 경험에 붙이기
      const attach = (fileKey: string, who = cookie) =>
        call('post', me + '/experiences', who, {
          experiences: [
            {
              experienceType: 'LICENSE',
              title: '요양보호사 1급',
              acquiredYear: 2018,
              fileKey,
              source: 'OCR',
            },
          ],
        });
      const created = await attach(first.body.fileKey).expect(201);
      const experience = created.body.experiences[0];
      expect(experience).toMatchObject({ hasFile: true, source: 'OCR' });
      // 이미 붙은 파일, 남의 파일은 다시 붙일 수 없다.
      expect(fieldOf(await attach(first.body.fileKey).expect(422))).toBe(
        'experiences[0].fileKey',
      );
      await attach(first.body.fileKey, other.cookie).expect(422);
      // 만료된 파일도 붙일 수 없고, 다음 업로드 때 지운다.
      const metaPath = join(
        storageDir,
        String(memberId),
        `${failed.body.fileKey}.json`,
      );
      const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
      meta.createdAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
      writeFileSync(metaPath, JSON.stringify(meta));
      await attach(failed.body.fileKey).expect(422);

      // 사진 보기
      const filePath = `${me}/experiences/${experience.id}/file`;
      const file = await http()
        .get(filePath)
        .set('Cookie', cookie)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(file.headers['content-type']).toBe('image/png');
      expect(file.headers['cache-control']).toBe('private, no-store');
      expect(file.body).toEqual(png);
      expect(
        paths[me + '/experiences/{id}/file'].get!.responses[200],
      ).toBeDefined();
      await http().get(filePath).set('Cookie', other.cookie).expect(404);

      // 사진 교체: 이전 파일은 지운다.
      const replace = await send(png, {
        docType: 'LICENSE',
        ocr: 'false',
      }).expect(201);
      expect(existsSync(stored(failed.body.fileKey))).toBe(false);
      const replaced = await call(
        'patch',
        `${me}/experiences/${experience.id}`,
        cookie,
        { fileKey: replace.body.fileKey },
      ).expect(200);
      expect(replaced.body.experience.hasFile).toBe(true);
      expect(existsSync(stored(first.body.fileKey))).toBe(false);
      expect(existsSync(stored(replace.body.fileKey))).toBe(true);
      // 같은 파일을 다시 보내면 그대로 둔다.
      await call('patch', `${me}/experiences/${experience.id}`, cookie, {
        fileKey: replace.body.fileKey,
      }).expect(200);
      expect(existsSync(stored(replace.body.fileKey))).toBe(true);

      // 사진 떼기와 경험 삭제
      const detached = await call(
        'patch',
        `${me}/experiences/${experience.id}`,
        cookie,
        { fileKey: null },
      ).expect(200);
      expect(detached.body.experience.hasFile).toBe(false);
      expect(existsSync(stored(replace.body.fileKey))).toBe(false);
      await http().get(filePath).set('Cookie', cookie).expect(404);

      const second = await attach(skipped.body.fileKey).expect(201);
      await call(
        'delete',
        `${me}/experiences/${second.body.experiences[0].id}`,
        cookie,
      ).expect(200);
      expect(existsSync(stored(skipped.body.fileKey))).toBe(false);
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
