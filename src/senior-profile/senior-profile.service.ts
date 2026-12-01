import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { AuthError, unauthenticated } from '../auth/auth-error.js';
import type { AuthenticatedRequest } from '../auth/session-auth.guard.js';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import type { ExperienceType, ProfileItemResponseType } from '../db/enums.js';
import {
  consentEvent,
  member,
  profileField,
  profileItem,
  profileItemOption,
  region,
  seniorExperience,
  seniorInterview,
  seniorProfile,
  seniorProfileAnswer,
  seniorRegion,
} from '../db/schema.js';
import { invalid } from '../org-jobs/org-jobs.input.js';
import {
  EXTRACT_ANSWER_QUESTIONS,
  EXTRACT_TIMEOUT_MS,
  extractPrompt,
  extractSchema,
  FOLLOW_UP_TIMEOUT_MS,
  followUpPrompt,
  followUpSchema,
  readExtract,
  readFollowUp,
  SPEAKING_QUESTION_TEXT,
} from './interview-ai.js';
import { sniffAudioType, TRANSCRIBE_TIMEOUT_MS } from './audio.js';
import { ClovaOcrClient, OCR_FORMATS } from './clova-ocr.client.js';
import {
  EVIDENCE_TTL_MS,
  type EvidenceDocType,
  failedOcr,
  ocrCandidate,
  type OcrResult,
  sniffImageType,
} from './evidence-ocr.js';
import {
  EVIDENCE_KEY,
  EVIDENCE_STORAGE,
  type EvidenceStorage,
  storageKey,
} from './evidence-storage.js';
import { OpenAiClient } from './openai.client.js';
import {
  CATEGORY_ITEM_CODES,
  DEPENDENT_ITEMS,
  SPEAKING_QUESTIONS,
  TEXT_ITEM_CODES,
} from './senior-profile.contract.js';
import {
  notFound,
  type AnswerInput,
  type BasicInfoPatch,
  type ConsentsPatch,
  type ExperienceCreate,
  type ExperienceFields,
  readExperiencePatch,
  type readEvidenceUpload,
  todayKst,
  AUDIO_UNSUPPORTED,
  unsupportedFileType,
  type readFollowUpRequest,
  type readTranscribeRequest,
  type readInterview,
  type readRegions,
} from './senior-profile.input.js';

type User = AuthenticatedRequest['user'];
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Db = Database | Tx;
type Profile = typeof seniorProfile.$inferSelect;
type Experience = typeof seniorExperience.$inferSelect;

const forbidden = () =>
  new AuthError(403, 'FORBIDDEN', '시니어 계정이 필요합니다.');
const notCreated = () =>
  new AuthError(
    409,
    'PROFILE_NOT_CREATED',
    '이름을 먼저 저장해 프로필을 만들어 주세요.',
  );
const consentRequired = () =>
  new AuthError(403, 'CONSENT_REQUIRED', '인터뷰·AI 처리 동의가 필요합니다.');
const textItems = new Set<string>(TEXT_ITEM_CODES);
const BASIC_INFO_REQUIRED = ['birthDate', 'address', 'programType'] as const;
const experienceOrder: ExperienceType[] = [
  'CAREER',
  'LIFE',
  'EDUCATION',
  'LICENSE',
];
// MySQL DATETIME은 초 단위라 같은 값을 응답하도록 밀리초를 버린다.
const now = () => new Date(Math.floor(Date.now() / 1000) * 1000);

type CatalogItem = {
  id: number;
  code: string;
  label: string;
  questionCode: string;
  responseType: ProfileItemResponseType;
  fieldId: number;
  sortOrder: number;
  levels: number[];
  options: { level: number; label: string }[];
};
type Catalog = {
  fields: {
    id: number;
    code: string;
    name: string;
    category: string;
    isRequired: boolean;
  }[];
  items: CatalogItem[];
  byCode: Map<string, CatalogItem>;
  byId: Map<number, CatalogItem>;
};

function allowedLevels(item: CatalogItem) {
  switch (item.responseType) {
    case 'SCALE_3':
      return [0, 1, 2];
    case 'SINGLE_CHOICE':
      return item.levels;
    default:
      return [0, 1];
  }
}

@Injectable()
export class SeniorProfileService {
  // 기준 데이터는 마이그레이션으로만 바뀌므로 프로세스 안에서 한 번만 읽는다.
  private catalogCache?: Promise<Catalog>;

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(OpenAiClient) private readonly llm: OpenAiClient,
    @Inject(ClovaOcrClient) private readonly ocr: ClovaOcrClient,
    @Inject(EVIDENCE_STORAGE) private readonly storage: EvidenceStorage,
  ) {}

  private readonly logger = new Logger(SeniorProfileService.name);

  private catalog() {
    this.catalogCache ??= this.loadCatalog().catch((error: unknown) => {
      this.catalogCache = undefined;
      throw error;
    });
    return this.catalogCache;
  }

  private async loadCatalog(): Promise<Catalog> {
    const [fields, items, options] = await Promise.all([
      this.db
        .select({
          id: profileField.id,
          code: profileField.code,
          name: profileField.name,
          category: profileField.category,
          isRequired: profileField.isRequired,
        })
        .from(profileField)
        .orderBy(asc(profileField.sortOrder), asc(profileField.id)),
      this.db
        .select({
          id: profileItem.id,
          code: profileItem.code,
          label: profileItem.label,
          questionCode: profileItem.questionCode,
          responseType: profileItem.responseType,
          fieldId: profileItem.profileFieldId,
          sortOrder: profileItem.sortOrder,
        })
        .from(profileItem)
        .orderBy(asc(profileItem.sortOrder), asc(profileItem.id)),
      this.db
        .select({
          itemId: profileItemOption.profileItemId,
          level: profileItemOption.level,
          label: profileItemOption.label,
        })
        .from(profileItemOption)
        .orderBy(asc(profileItemOption.level)),
    ]);
    const catalogItems = items.map((item) => {
      const own = options.filter((option) => option.itemId === item.id);
      return {
        ...item,
        levels: own.map((option) => option.level),
        options: own.map(({ level, label }) => ({ level, label })),
      };
    });
    return {
      fields,
      items: catalogItems,
      byCode: new Map(catalogItems.map((item) => [item.code, item])),
      byId: new Map(catalogItems.map((item) => [item.id, item])),
    };
  }

  // -------------------------------------------------------------------
  // 공통
  // -------------------------------------------------------------------

  /** 본문 검증보다 먼저 역할을 확인해 다른 역할에는 422 대신 403을 준다. */
  assertSenior(user: User) {
    this.memberId(user);
  }

  private memberId(user: User) {
    if (user.role !== 'SENIOR') throw forbidden();
    return user.memberId;
  }

  private async findProfile(db: Db, memberId: number, lock = false) {
    const query = db
      .select()
      .from(seniorProfile)
      .where(eq(seniorProfile.memberId, memberId));
    const [row] = await (lock ? query.for('update') : query);
    return row as Profile | undefined;
  }

  private async requireProfile(db: Db, user: User, lock = false) {
    const profile = await this.findProfile(db, this.memberId(user), lock);
    if (!profile) throw notCreated();
    return profile;
  }

  /** 필수정보 충족 여부. 저장하지 않고 매번 계산한다 (명세 1.2). */
  private async completeness(db: Db, profile: Profile | undefined) {
    const catalog = await this.catalog();
    const missingBasicInfo = BASIC_INFO_REQUIRED.filter(
      (key) => !profile || profile[key] === null,
    );
    let answeredFields = new Set<number>();
    let hasRegion = false;
    let hasExperience = false;
    if (profile) {
      const [answers, regions, experiences] = await Promise.all([
        db
          .select({ itemId: seniorProfileAnswer.profileItemId })
          .from(seniorProfileAnswer)
          .where(eq(seniorProfileAnswer.seniorProfileId, profile.id)),
        db
          .select({ id: seniorRegion.id })
          .from(seniorRegion)
          .where(eq(seniorRegion.seniorProfileId, profile.id))
          .limit(1),
        db
          .select({ id: seniorExperience.id })
          .from(seniorExperience)
          .where(
            and(
              eq(seniorExperience.seniorProfileId, profile.id),
              inArray(seniorExperience.experienceType, ['CAREER', 'LIFE']),
            ),
          )
          .limit(1),
      ]);
      answeredFields = new Set(
        answers.map((answer) => catalog.byId.get(answer.itemId)?.fieldId ?? 0),
      );
      hasRegion = profile.regionAny || regions.length > 0;
      hasExperience = experiences.length > 0;
    }
    // 하위 항목도 별도 입력 API도 없는 필수 문항은 입력할 방법이 없으므로 셈에서 뺀다.
    const requiredFields = catalog.fields.filter(
      (field) =>
        field.isRequired &&
        (field.code === 'WORK_REGION' ||
          field.code === 'COMPETENCY' ||
          catalog.items.some((item) => item.fieldId === field.id)),
    );
    const missingFields = requiredFields
      .filter((field) => {
        if (field.code === 'WORK_REGION') return !hasRegion;
        if (field.code === 'COMPETENCY') return !hasExperience;
        return !answeredFields.has(field.id);
      })
      .map((field) => field.code);
    // 필수 기본정보 3개와 필수 문항을 한 칸씩 같은 무게로 센다.
    const requiredCount = BASIC_INFO_REQUIRED.length + requiredFields.length;
    const completedCount =
      requiredCount - missingBasicInfo.length - missingFields.length;
    return {
      isComplete: completedCount === requiredCount,
      // 내림이라 모두 채우기 전에는 100이 되지 않는다.
      percent: Math.floor((completedCount * 100) / requiredCount),
      requiredCount,
      completedCount,
      missingBasicInfo,
      missingFields,
    };
  }

  private basicInfo(profile: Profile | undefined, phone: string) {
    return {
      name: profile?.name ?? null,
      phone: profile?.phone ?? phone,
      birthDate: profile?.birthDate ?? null,
      postalCode: profile?.postalCode ?? null,
      address: profile?.address ?? null,
      addressDetail: profile?.addressDetail ?? null,
      emergencyContactRelation: profile?.emergencyContactRelation ?? null,
      emergencyContactPhone: profile?.emergencyContactPhone ?? null,
      educationLevel: profile?.educationLevel ?? null,
      householdType: profile?.householdType ?? null,
      programType: profile?.programType ?? null,
      hasPriorParticipation: profile?.hasPriorParticipation ?? null,
      priorParticipationNote: profile?.priorParticipationNote ?? null,
      availableFrom: profile?.availableFrom ?? null,
      preferredTaskNote: profile?.preferredTaskNote ?? null,
      avoidedTaskNote: profile?.avoidedTaskNote ?? null,
    };
  }

  private consents(profile: Profile | undefined) {
    const entry = (at: Date | null | undefined, agreed = at != null) => ({
      agreed,
      agreedAt: at ?? null,
    });
    return {
      aiProcessing: entry(profile?.aiConsentAt),
      optionalInfo: entry(profile?.optionalConsentAt),
      adminInfo: entry(profile?.adminConsentAt),
      publicProfile: entry(
        profile?.isPublic ? profile.publicAgreedAt : null,
        profile?.isPublic ?? false,
      ),
    };
  }

  private async workRegion(db: Db, profile: Profile) {
    const rows = await db
      .select({ regionId: seniorRegion.regionId })
      .from(seniorRegion)
      .where(eq(seniorRegion.seniorProfileId, profile.id))
      .orderBy(asc(seniorRegion.regionId));
    return {
      regionAny: profile.regionAny,
      regionIds: rows.map((row) => String(row.regionId)),
    };
  }

  private async experienceView(rows: Experience[]) {
    const catalog = await this.catalog();
    return rows.map((row) => ({
      id: String(row.id),
      experienceType: row.experienceType,
      title: row.title,
      organizationName: row.organizationName,
      periodRange: row.periodRange,
      acquiredYear: row.acquiredYear,
      periodNote: row.periodNote,
      description: row.description,
      skills: row.skills,
      categoryItemCode:
        row.categoryItemId === null
          ? null
          : (catalog.byId.get(row.categoryItemId)?.code ?? null),
      hasFile: row.fileUrl !== null,
      source: row.source,
      interviewId: row.interviewId === null ? null : String(row.interviewId),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }

  private async readExperiences(
    db: Db,
    profileId: number,
    types?: ExperienceType[],
  ) {
    const rows = await db
      .select()
      .from(seniorExperience)
      .where(
        and(
          eq(seniorExperience.seniorProfileId, profileId),
          types ? inArray(seniorExperience.experienceType, types) : undefined,
        ),
      )
      .orderBy(desc(seniorExperience.id));
    // 유형 순, 같은 유형 안에서는 최신순 (명세 6.2)
    rows.sort(
      (a, b) =>
        experienceOrder.indexOf(a.experienceType) -
        experienceOrder.indexOf(b.experienceType),
    );
    return this.experienceView(rows);
  }

  // -------------------------------------------------------------------
  // 기준 데이터
  // -------------------------------------------------------------------

  async questions() {
    const catalog = await this.catalog();
    // 기준 데이터 라벨에 남아 있는 DB 설명 문구는 화면에 보이지 않게 뗀다.
    const label = (value: string) =>
      value.replace(/\s*\([^()]*text_value\)$/, '');
    return {
      fields: catalog.fields.map((field) => {
        const questions: {
          questionCode: string;
          responseType: ProfileItemResponseType;
          items: object[];
        }[] = [];
        for (const item of catalog.items) {
          if (item.fieldId !== field.id) continue;
          let question = questions.find(
            (entry) => entry.questionCode === item.questionCode,
          );
          if (!question) {
            question = {
              questionCode: item.questionCode,
              responseType: item.responseType,
              items: [],
            };
            questions.push(question);
          }
          question.items.push({
            code: item.code,
            label: label(item.label),
            hasText: textItems.has(item.code),
            options: item.options,
          });
        }
        return {
          code: field.code,
          name: field.name,
          category: field.category,
          isRequired: field.isRequired,
          questions,
        };
      }),
    };
  }

  async regions() {
    const rows = await this.db
      .select({
        id: region.id,
        sido: region.sido,
        sigungu: region.sigungu,
        dong: region.dong,
      })
      .from(region)
      .orderBy(
        asc(region.sido),
        asc(region.sigungu),
        asc(region.dong),
        asc(region.id),
      );
    return { regions: rows.map((row) => ({ ...row, id: String(row.id) })) };
  }

  // -------------------------------------------------------------------
  // 내 프로필
  // -------------------------------------------------------------------

  async profile(user: User) {
    const memberId = this.memberId(user);
    return this.db.transaction(
      async (tx) => {
        const profile = await this.findProfile(tx, memberId);
        if (!profile) {
          const [account] = await tx
            .select({ phone: member.phone })
            .from(member)
            .where(eq(member.id, memberId));
          if (!account) throw unauthenticated();
          return {
            profileId: null,
            basicInfo: this.basicInfo(undefined, account.phone),
            consents: this.consents(undefined),
            workRegion: { regionAny: false, regionIds: [] },
            answers: [],
            experiences: [],
            completeness: await this.completeness(tx, undefined),
          };
        }
        const catalog = await this.catalog();
        const answers = await tx
          .select()
          .from(seniorProfileAnswer)
          .where(eq(seniorProfileAnswer.seniorProfileId, profile.id));
        answers.sort(
          (a, b) =>
            (catalog.byId.get(a.profileItemId)?.sortOrder ?? 0) -
            (catalog.byId.get(b.profileItemId)?.sortOrder ?? 0),
        );
        return {
          profileId: String(profile.id),
          basicInfo: this.basicInfo(profile, profile.phone),
          consents: this.consents(profile),
          workRegion: await this.workRegion(tx, profile),
          answers: answers.map((answer) => ({
            itemCode: catalog.byId.get(answer.profileItemId)?.code ?? '',
            level: answer.level,
            textValue: answer.textValue,
            source: answer.source,
            updatedAt: answer.updatedAt,
          })),
          experiences: await this.readExperiences(tx, profile.id),
          completeness: await this.completeness(tx, profile),
        };
      },
      { isolationLevel: 'repeatable read' },
    );
  }

  saveBasicInfo(user: User, input: BasicInfoPatch) {
    const memberId = this.memberId(user);
    return this.db.transaction(async (tx) => {
      let profile = await this.findProfile(tx, memberId, true);
      if (!profile) {
        if (input.name == null) throw notCreated();
        profile = await this.createProfile(tx, memberId, input.name);
      }
      const update: BasicInfoPatch = { ...input };
      // 이전 참여가 없으면 참여 내용도 지운다 (명세 4.3).
      const hasPrior =
        input.hasPriorParticipation !== undefined
          ? input.hasPriorParticipation
          : profile.hasPriorParticipation;
      if (hasPrior === false) update.priorParticipationNote = null;
      if (Object.keys(update).length) {
        await tx
          .update(seniorProfile)
          .set(update)
          .where(eq(seniorProfile.id, profile.id));
      }
      if (input.name != null)
        await tx
          .update(member)
          .set({ name: input.name })
          .where(eq(member.id, memberId));
      const saved = (await this.findProfile(tx, memberId))!;
      return {
        profileId: String(saved.id),
        basicInfo: this.basicInfo(saved, saved.phone),
        completeness: await this.completeness(tx, saved),
      };
    });
  }

  /**
   * 엑셀로 먼저 등록돼 계정과 연결되지 않은 같은 번호의 행이 있으면 그 행을 연결하고,
   * 없으면 새로 만든다. 다른 계정에 연결된 행이면 충돌 (명세 4.1).
   */
  private async createProfile(tx: Tx, memberId: number, name: string) {
    const [account] = await tx
      .select({ phone: member.phone })
      .from(member)
      .where(eq(member.id, memberId));
    if (!account) throw unauthenticated();
    const [existing] = await tx
      .select()
      .from(seniorProfile)
      .where(eq(seniorProfile.phone, account.phone))
      .for('update');
    if (existing) {
      if (existing.memberId !== null)
        throw new AuthError(
          409,
          'PROFILE_CONFLICT',
          '같은 전화번호의 프로필이 다른 계정에 연결돼 있습니다.',
        );
      await tx
        .update(seniorProfile)
        .set({ memberId })
        .where(eq(seniorProfile.id, existing.id));
    } else {
      await tx
        .insert(seniorProfile)
        .values({ memberId, phone: account.phone, name });
    }
    return (await this.findProfile(tx, memberId, true))!;
  }

  saveConsents(user: User, input: ConsentsPatch) {
    return this.db.transaction(async (tx) => {
      const profile = await this.requireProfile(tx, user, true);
      const at = now();
      // 이미 동의한 항목에 다시 true를 보내면 시각을 바꾸지 않는다.
      const stamp = (current: Date | null, agreed: boolean | undefined) =>
        agreed === undefined ? current : agreed ? (current ?? at) : null;
      const isPublic = input.publicProfile ?? profile.isPublic;
      await tx
        .update(seniorProfile)
        .set({
          aiConsentAt: stamp(profile.aiConsentAt, input.aiProcessing),
          optionalConsentAt: stamp(
            profile.optionalConsentAt,
            input.optionalInfo,
          ),
          adminConsentAt: stamp(profile.adminConsentAt, input.adminInfo),
          isPublic,
          publicAgreedAt: isPublic
            ? profile.isPublic
              ? profile.publicAgreedAt
              : at
            : null,
        })
        .where(eq(seniorProfile.id, profile.id));
      // 공개 여부는 수요처 검색에 영향을 주므로 기존 동의 이력(consent_event)에 남긴다.
      if (isPublic !== profile.isPublic)
        await tx.insert(consentEvent).values({
          memberId: user.memberId,
          purpose: 'PUBLIC_PROFILE',
          granted: isPublic,
          version: 'public_profile-v1',
          createdAt: at,
        });
      const saved = (await this.findProfile(tx, user.memberId))!;
      return { consents: this.consents(saved) };
    });
  }

  saveRegions(user: User, input: ReturnType<typeof readRegions>) {
    return this.db.transaction(async (tx) => {
      const profile = await this.requireProfile(tx, user, true);
      if (input.regionIds.length) {
        const found = await tx
          .select({ id: region.id })
          .from(region)
          .where(inArray(region.id, input.regionIds));
        if (found.length !== input.regionIds.length)
          invalid('regionIds', '없는 지역이 있습니다.');
      }
      await tx
        .update(seniorProfile)
        .set({ regionAny: input.regionAny })
        .where(eq(seniorProfile.id, profile.id));
      await tx
        .delete(seniorRegion)
        .where(eq(seniorRegion.seniorProfileId, profile.id));
      if (input.regionIds.length)
        await tx.insert(seniorRegion).values(
          input.regionIds.map((regionId) => ({
            seniorProfileId: profile.id,
            regionId,
          })),
        );
      const saved = { ...profile, regionAny: input.regionAny };
      return {
        workRegion: await this.workRegion(tx, saved),
        completeness: await this.completeness(tx, saved),
      };
    });
  }

  saveAnswers(user: User, answers: AnswerInput[]) {
    return this.db.transaction(async (tx) => {
      const profile = await this.requireProfile(tx, user, true);
      const catalog = await this.catalog();
      const stored = await tx
        .select({
          itemId: seniorProfileAnswer.profileItemId,
          level: seniorProfileAnswer.level,
        })
        .from(seniorProfileAnswer)
        .where(eq(seniorProfileAnswer.seniorProfileId, profile.id));
      const storedLevel = new Map(
        stored.map((row) => [catalog.byId.get(row.itemId)?.code, row.level]),
      );
      const sent = new Map(answers.map((answer) => [answer.itemCode, answer]));
      const rows = answers.map((answer, i) => {
        const item = catalog.byCode.get(answer.itemCode);
        if (!item) invalid(`answers[${i}].itemCode`, '알 수 없는 항목입니다.');
        // DB는 level >= 0만 검사하므로 형식별 허용값은 여기서 막는다 (명세 4.6).
        if (!allowedLevels(item).includes(answer.level))
          invalid(`answers[${i}].level`);
        return {
          seniorProfileId: profile.id,
          profileItemId: item.id,
          level: answer.level,
          textValue: answer.level === 0 ? null : answer.textValue,
          source: answer.source,
        };
      });
      // 복수 선택 질문은 그 질문 페이지의 항목을 전부 보내야 한다.
      const multiQuestions = new Set(
        answers
          .map((answer) => catalog.byCode.get(answer.itemCode)!)
          .filter((item) => item.responseType === 'MULTI_CHOICE')
          .map((item) => item.questionCode),
      );
      for (const questionCode of multiQuestions) {
        const missing = catalog.items.some(
          (item) => item.questionCode === questionCode && !sent.has(item.code),
        );
        if (missing)
          invalid('answers', `${questionCode} 질문의 보기를 모두 보내 주세요.`);
      }
      // 딸린 항목: 앞 항목 때문에 묻지 않는 항목은 받지 않고 기존 응답도 지운다.
      const removeChildren: number[] = [];
      for (const [parent, { skipLevel, child }] of Object.entries(
        DEPENDENT_ITEMS,
      )) {
        const level = sent.get(parent)?.level ?? storedLevel.get(parent);
        if (level !== skipLevel) continue;
        if (sent.has(child))
          invalid(
            `answers[${answers.findIndex((a) => a.itemCode === child)}].itemCode`,
            `${parent} 응답에 따라 묻지 않는 항목입니다.`,
          );
        removeChildren.push(catalog.byCode.get(child)!.id);
      }
      if (removeChildren.length)
        await tx
          .delete(seniorProfileAnswer)
          .where(
            and(
              eq(seniorProfileAnswer.seniorProfileId, profile.id),
              inArray(seniorProfileAnswer.profileItemId, removeChildren),
            ),
          );
      await tx
        .insert(seniorProfileAnswer)
        .values(rows)
        .onDuplicateKeyUpdate({
          set: {
            level: sql`values(${seniorProfileAnswer.level})`,
            textValue: sql`values(${seniorProfileAnswer.textValue})`,
            source: sql`values(${seniorProfileAnswer.source})`,
          },
        });
      return {
        savedCount: rows.length,
        completeness: await this.completeness(tx, profile),
      };
    });
  }

  // -------------------------------------------------------------------
  // 인터뷰
  // -------------------------------------------------------------------

  async interviewState(user: User) {
    const memberId = this.memberId(user);
    return this.db.transaction(
      async (tx) => {
        const profile = await this.findProfile(tx, memberId);
        const catalog = await this.catalog();
        const interviews = profile
          ? await tx
              .select({
                id: seniorInterview.id,
                questionCode: seniorInterview.questionCode,
                extractStatus: seniorInterview.extractStatus,
              })
              .from(seniorInterview)
              .where(eq(seniorInterview.seniorProfileId, profile.id))
              .orderBy(desc(seniorInterview.id))
          : [];
        const answered = new Map<string, number>();
        if (profile) {
          const rows = await tx
            .select({
              itemId: seniorProfileAnswer.profileItemId,
              level: seniorProfileAnswer.level,
            })
            .from(seniorProfileAnswer)
            .where(eq(seniorProfileAnswer.seniorProfileId, profile.id));
          for (const row of rows) {
            const code = catalog.byId.get(row.itemId)?.code;
            if (code) answered.set(code, row.level);
          }
        }
        // 앞 항목 때문에 묻지 않는 딸린 항목은 건너뛴다 (명세 5.2).
        const skipped = new Set(
          Object.entries(DEPENDENT_ITEMS)
            .filter(([parent, rule]) => answered.get(parent) === rule.skipLevel)
            .map(([, rule]) => rule.child),
        );
        const next = catalog.items.find(
          (item) => !answered.has(item.code) && !skipped.has(item.code),
        );
        return {
          hasName: profile !== undefined,
          aiConsent: profile?.aiConsentAt != null,
          // 질문별로 id가 가장 큰 행이 현재 답이다 (created_at은 초 단위).
          speakingQuestions: SPEAKING_QUESTIONS.map((questionCode) => {
            const latest = interviews.find(
              (row) => row.questionCode === questionCode,
            );
            return {
              questionCode,
              answered: latest !== undefined,
              interviewId: latest ? String(latest.id) : null,
              extractStatus: latest?.extractStatus ?? null,
            };
          }),
          nextQuestionCode: next?.questionCode ?? null,
          completeness: await this.completeness(tx, profile),
        };
      },
      { isolationLevel: 'repeatable read' },
    );
  }

  saveInterview(user: User, input: ReturnType<typeof readInterview>) {
    return this.db.transaction(async (tx) => {
      const profile = await this.requireProfile(tx, user);
      if (profile.aiConsentAt === null) throw consentRequired();
      const createdAt = now();
      const [{ id }] = await tx
        .insert(seniorInterview)
        .values({ seniorProfileId: profile.id, ...input, createdAt })
        .$returningId();
      return {
        id: String(id),
        questionCode: input.questionCode,
        inputMode: input.inputMode,
        extractStatus: 'PENDING' as const,
        createdAt,
      };
    });
  }

  /** 추가 질문 하나를 만든다. 아무것도 저장하지 않는다 (명세 5.3). */
  async followUp(user: User, input: ReturnType<typeof readFollowUpRequest>) {
    const profile = await this.requireProfile(this.db, user);
    if (profile.aiConsentAt === null) throw consentRequired();
    // 추가 질문은 말하기 질문 하나당 1번만 한다.
    if (input.turns.length > 1) return { followUpQuestion: null };
    const output = await this.llm.json({
      name: 'interview_follow_up',
      ...followUpPrompt(input.questionCode, input.turns),
      schema: followUpSchema,
      timeoutMs: FOLLOW_UP_TIMEOUT_MS,
    });
    return { followUpQuestion: readFollowUp(output) };
  }

  /**
   * 말하기 답변 녹음을 텍스트로 바꾼다. 녹음과 결과는 저장하지 않는다.
   * 외부 호출이 길어질 수 있어 트랜잭션 밖에서 부른다.
   */
  async transcribe(
    user: User,
    input: ReturnType<typeof readTranscribeRequest>,
  ) {
    const profile = await this.requireProfile(this.db, user);
    if (profile.aiConsentAt === null) throw consentRequired();
    const contentType = sniffAudioType(input.data);
    if (!contentType) throw unsupportedFileType(AUDIO_UNSUPPORTED);
    const text = await this.llm.transcribe(input.data, contentType, {
      // 질문 문구를 함께 주면 짧은 답변의 낱말을 더 잘 알아듣는다.
      prompt: input.questionCode
        ? SPEAKING_QUESTION_TEXT[input.questionCode]
        : undefined,
      timeoutMs: TRANSCRIBE_TIMEOUT_MS,
    });
    return { text };
  }

  /** 답변 원문에서 경력·응답 후보를 뽑는다. 후보는 저장하지 않는다 (명세 5.5). */
  async extract(user: User, interviewIds?: number[]) {
    const { rows } = await this.db.transaction(
      async (tx) => {
        const profile = await this.requireProfile(tx, user);
        if (profile.aiConsentAt === null) throw consentRequired();
        const mine = await tx
          .select({
            id: seniorInterview.id,
            questionCode: seniorInterview.questionCode,
            rawText: seniorInterview.rawText,
            extractStatus: seniorInterview.extractStatus,
          })
          .from(seniorInterview)
          .where(
            and(
              eq(seniorInterview.seniorProfileId, profile.id),
              interviewIds
                ? inArray(seniorInterview.id, interviewIds)
                : undefined,
            ),
          )
          .orderBy(desc(seniorInterview.id));
        if (interviewIds) {
          // 내 것이 아닌 ID가 섞이면 존재 여부를 구분하지 않고 404
          if (mine.length !== interviewIds.length) throw notFound();
          return { rows: mine };
        }
        // 질문별 최신 행 중 추출을 마치지 않은 것만
        const latest = SPEAKING_QUESTIONS.flatMap((code) => {
          const row = mine.find((entry) => entry.questionCode === code);
          return row && row.extractStatus !== 'DONE' ? [row] : [];
        });
        return { rows: latest };
      },
      { isolationLevel: 'repeatable read' },
    );
    if (!rows.length)
      return { interviews: [], candidates: { experiences: [], answers: [] } };

    const catalog = await this.catalog();
    const answerItems = catalog.items
      .filter((item) =>
        (EXTRACT_ANSWER_QUESTIONS as readonly string[]).includes(
          item.questionCode,
        ),
      )
      .map(({ code, label, questionCode }) => ({ code, label, questionCode }));
    const answerCodes = answerItems.map((item) => item.code);
    const categoryItems = CATEGORY_ITEM_CODES.map((code) => ({
      code,
      label: catalog.byCode.get(code)?.label ?? code,
    }));
    const ids = rows.map((row) => row.id);
    const mark = (extractStatus: 'DONE' | 'FAILED') =>
      this.db
        .update(seniorInterview)
        .set({ extractStatus })
        .where(inArray(seniorInterview.id, ids));

    // 20초 동안 DB 연결과 잠금을 잡지 않도록 LLM은 트랜잭션 밖에서 부른다.
    let output: unknown;
    try {
      output = await this.llm.json({
        name: 'interview_extract',
        ...extractPrompt(rows, answerItems, categoryItems),
        schema: extractSchema(answerCodes),
        timeoutMs: EXTRACT_TIMEOUT_MS,
      });
    } catch (error) {
      await mark('FAILED');
      throw error;
    }
    const candidates = readExtract(output, ids, answerCodes);
    await mark('DONE');
    return {
      interviews: ids.map((id) => ({
        id: String(id),
        extractStatus: 'DONE' as const,
      })),
      candidates,
    };
  }

  // -------------------------------------------------------------------
  // 경력·경험·교육·자격
  // -------------------------------------------------------------------

  async experiences(user: User, types?: ExperienceType[]) {
    const profile = await this.requireProfile(this.db, user);
    return {
      experiences: await this.readExperiences(this.db, profile.id, types),
    };
  }

  private async categoryId(code: string | null | undefined) {
    if (code === undefined) return undefined;
    if (code === null) return null;
    return (await this.catalog()).byCode.get(code)?.id ?? null;
  }

  private async values(fields: ExperienceFields, memberId: number) {
    const { categoryItemCode, fileKey, ...rest } = fields;
    const categoryItemId = await this.categoryId(categoryItemCode);
    return {
      ...rest,
      ...(categoryItemId === undefined ? {} : { categoryItemId }),
      ...(fileKey === undefined
        ? {}
        : { fileUrl: fileKey === null ? null : storageKey(memberId, fileKey) }),
    };
  }

  /**
   * 경험에 붙일 사진 확인 (명세 6.3): 내가 올렸고, 24시간이 지나지 않았고,
   * 다른 경험에 붙지 않은 파일이어야 한다. 프로필 행을 잠근 트랜잭션에서 부른다.
   */
  private async assertAttachable(
    tx: Tx,
    memberId: number,
    entries: { fileKey: string; field: string }[],
  ) {
    if (!entries.length) return;
    const keys = entries.map((entry) => storageKey(memberId, entry.fileKey));
    const dup = keys.findIndex((key, i) => keys.indexOf(key) !== i);
    if (dup !== -1)
      invalid(entries[dup].field, '같은 사진을 두 경험에 붙일 수 없습니다.');
    const used = await tx
      .select({ fileUrl: seniorExperience.fileUrl })
      .from(seniorExperience)
      .where(inArray(seniorExperience.fileUrl, keys));
    const taken = new Set(used.map((row) => row.fileUrl));
    for (const [i, key] of keys.entries()) {
      const stored = await this.storage.get(key);
      if (!stored || taken.has(key) || this.expired(stored.createdAt))
        invalid(entries[i].field, '사진을 다시 올려 주세요.');
    }
  }

  private expired(createdAt: Date) {
    return Date.now() > createdAt.getTime() + EVIDENCE_TTL_MS;
  }

  /** 커밋한 뒤에 파일을 지운다. 실패해도 응답은 성공으로 두고 기록만 남긴다. */
  private async removeFiles(keys: (string | null)[]) {
    for (const key of keys) {
      if (!key || !EVIDENCE_KEY.test(key)) continue;
      await this.storage.delete(key).catch((error: unknown) => {
        this.logger.error(`Evidence delete failed: ${(error as Error).name}`);
      });
    }
  }

  addExperiences(user: User, inputs: ExperienceCreate[]) {
    return this.db.transaction(async (tx) => {
      const profile = await this.requireProfile(tx, user, true);
      await this.assertAttachable(
        tx,
        user.memberId,
        inputs.flatMap((input, i) =>
          input.fileKey
            ? [{ fileKey: input.fileKey, field: `experiences[${i}].fileKey` }]
            : [],
        ),
      );
      // DB FK는 남의 인터뷰 ID도 통과시키므로 본인 것인지 여기서 확인한다 (명세 6.1).
      const interviewIds = [
        ...new Set(
          inputs.flatMap((input) =>
            input.interviewId === null ? [] : [input.interviewId],
          ),
        ),
      ];
      if (interviewIds.length) {
        const mine = await tx
          .select({ id: seniorInterview.id })
          .from(seniorInterview)
          .where(
            and(
              eq(seniorInterview.seniorProfileId, profile.id),
              inArray(seniorInterview.id, interviewIds),
            ),
          );
        const owned = new Set(mine.map((row) => row.id));
        const index = inputs.findIndex(
          (input) =>
            input.interviewId !== null && !owned.has(input.interviewId),
        );
        if (index !== -1) invalid(`experiences[${index}].interviewId`);
      }
      const ids: number[] = [];
      for (const input of inputs) {
        const { experienceType, source, interviewId, ...fields } = input;
        const [{ id }] = await tx
          .insert(seniorExperience)
          .values({
            ...(await this.values(fields, user.memberId)),
            title: input.title,
            seniorProfileId: profile.id,
            experienceType,
            source,
            interviewId,
          })
          .$returningId();
        ids.push(id);
      }
      const rows = await tx
        .select()
        .from(seniorExperience)
        .where(inArray(seniorExperience.id, ids))
        .orderBy(asc(seniorExperience.id));
      return {
        experiences: await this.experienceView(rows),
        completeness: await this.completeness(tx, profile),
      };
    });
  }

  async updateExperience(user: User, id: number, body: unknown) {
    const { result, removed } = await this.db.transaction(async (tx) => {
      // 사진을 붙일 때 같은 파일이 두 경험에 붙지 않도록 프로필 행을 잠근다.
      const profile = await this.requireProfile(tx, user, true);
      const scope = and(
        eq(seniorExperience.id, id),
        eq(seniorExperience.seniorProfileId, profile.id),
      );
      const [current] = await tx
        .select()
        .from(seniorExperience)
        .where(scope)
        .for('update');
      if (!current) throw notFound();
      // 유형별 허용 필드는 저장된 유형을 기준으로 검사한다.
      const fields = readExperiencePatch(body, current.experienceType);
      const keepsFile =
        fields.fileKey != null &&
        current.fileUrl === storageKey(user.memberId, fields.fileKey);
      if (fields.fileKey != null && !keepsFile)
        await this.assertAttachable(tx, user.memberId, [
          { fileKey: fields.fileKey, field: 'fileKey' },
        ]);
      const update = await this.values(fields, user.memberId);
      // 빈 본문은 바꿀 값이 없으므로 UPDATE 없이 현재 값을 돌려준다.
      if (Object.keys(update).length)
        await tx.update(seniorExperience).set(update).where(scope);
      const [saved] = await tx.select().from(seniorExperience).where(scope);
      return {
        result: {
          experience: (await this.experienceView([saved]))[0],
          completeness: await this.completeness(tx, profile),
        },
        // 사진을 바꾸거나 뗐으면 이전 파일을 지운다 (명세 6.4).
        removed: saved.fileUrl !== current.fileUrl ? current.fileUrl : null,
      };
    });
    await this.removeFiles([removed]);
    return result;
  }

  async removeExperience(user: User, id: number) {
    const { result, removed } = await this.db.transaction(async (tx) => {
      const profile = await this.requireProfile(tx, user);
      const scope = and(
        eq(seniorExperience.id, id),
        eq(seniorExperience.seniorProfileId, profile.id),
      );
      const [current] = await tx
        .select({ fileUrl: seniorExperience.fileUrl })
        .from(seniorExperience)
        .where(scope)
        .for('update');
      if (!current) throw notFound();
      await tx.delete(seniorExperience).where(scope);
      return {
        result: { completeness: await this.completeness(tx, profile) },
        removed: current.fileUrl,
      };
    });
    // 행과 붙어 있던 사진도 지운다 (명세 6.5).
    await this.removeFiles([removed]);
    return result;
  }

  // -------------------------------------------------------------------
  // 증빙 사진과 OCR (명세 7장)
  // -------------------------------------------------------------------

  async uploadEvidence(
    user: User,
    input: ReturnType<typeof readEvidenceUpload>,
  ) {
    await this.requireProfile(this.db, user);
    const contentType = sniffImageType(input.data);
    if (!contentType) throw unsupportedFileType();
    await this.sweepEvidence(user.memberId);
    const fileKey = `ev_${randomBytes(16).toString('hex')}`;
    await this.storage.put(storageKey(user.memberId, fileKey), input.data, {
      contentType,
      docType: input.docType,
    });
    let ocr: OcrResult = failedOcr('SKIPPED');
    if (input.ocr) {
      // OCR이 실패해도 업로드는 성공이다 (명세 7.2).
      ocr = await this.runOcr(input.data, contentType, input.docType).catch(
        () => failedOcr('FAILED'),
      );
    }
    return {
      fileKey,
      expiresAt: new Date(now().getTime() + EVIDENCE_TTL_MS),
      ocr,
    };
  }

  async retryOcr(user: User, fileKey: string) {
    await this.requireProfile(this.db, user);
    const key = storageKey(user.memberId, fileKey);
    const stored = await this.storage.get(key);
    if (!stored) throw notFound();
    if (this.expired(stored.createdAt)) {
      const [attached] = await this.db
        .select({ id: seniorExperience.id })
        .from(seniorExperience)
        .where(eq(seniorExperience.fileUrl, key))
        .limit(1);
      if (!attached) throw notFound();
    }
    if (!(stored.contentType in OCR_FORMATS))
      throw unsupportedFileType('JPG·PNG 사진만 글자를 인식할 수 있습니다.');
    // 재시도는 실패를 그대로 502·504로 알린다 (명세 7.3).
    return {
      ocr: await this.runOcr(
        stored.data,
        stored.contentType,
        stored.docType as EvidenceDocType,
      ),
    };
  }

  private async runOcr(
    data: Buffer,
    contentType: string,
    docType: EvidenceDocType,
  ): Promise<OcrResult> {
    if (!(contentType in OCR_FORMATS)) return failedOcr('FAILED');
    const lines = await this.ocr.recognize(data, contentType);
    return ocrCandidate(lines, docType, Number(todayKst().slice(0, 4)));
  }

  /** 24시간이 지나도록 경험에 붙지 않은 내 사진을 지운다 (명세 7.2). */
  private async sweepEvidence(memberId: number) {
    const expired = (await this.storage.list(`${memberId}/`)).filter((file) =>
      this.expired(file.createdAt),
    );
    if (!expired.length) return;
    const keys = expired.map((file) => file.key);
    const used = await this.db
      .select({ fileUrl: seniorExperience.fileUrl })
      .from(seniorExperience)
      .where(inArray(seniorExperience.fileUrl, keys));
    const attached = new Set(used.map((row) => row.fileUrl));
    await this.removeFiles(keys.filter((key) => !attached.has(key)));
  }

  /** 경험에 붙은 사진 원본 (명세 7.4). 저장소 주소는 노출하지 않는다. */
  async experienceFile(user: User, id: number) {
    const profile = await this.requireProfile(this.db, user);
    const [row] = await this.db
      .select({ fileUrl: seniorExperience.fileUrl })
      .from(seniorExperience)
      .where(
        and(
          eq(seniorExperience.id, id),
          eq(seniorExperience.seniorProfileId, profile.id),
        ),
      );
    // 기관·엑셀이 넣은 외부 주소처럼 저장소 키가 아닌 값은 내려주지 않는다.
    if (!row?.fileUrl || !EVIDENCE_KEY.test(row.fileUrl)) throw notFound();
    const stored = await this.storage.get(row.fileUrl);
    if (!stored) throw notFound();
    return { data: stored.data, contentType: stored.contentType };
  }
}
