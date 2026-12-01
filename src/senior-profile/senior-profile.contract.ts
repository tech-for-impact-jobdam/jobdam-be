import type { SchemaObject } from '@nestjs/swagger';
import {
  ANSWER_SOURCES,
  EDUCATION_LEVELS,
  EXPERIENCE_PERIOD_RANGES,
  EXPERIENCE_SOURCES,
  EXPERIENCE_TYPES,
  HOUSEHOLD_TYPES,
  INTERVIEW_EXTRACT_STATUSES,
  INTERVIEW_INPUT_MODES,
  PROFILE_ITEM_RESPONSE_TYPES,
  PROGRAM_TYPES,
} from '../db/enums.js';
import { idSchema, objectSchema } from '../org-jobs/org-jobs.contract.js';

// 시니어가 직접 보낼 수 있는 출처. ORG·IMPORT는 기관·엑셀 전용이다.
export const SELF_ANSWER_SOURCES = ['SELF', 'INTERVIEW', 'AI'] as const;
export const SELF_EXPERIENCE_SOURCES = ['SELF', 'INTERVIEW', 'OCR'] as const;
export const SPEAKING_QUESTIONS = ['ROLE', 'STORY', 'TASKS'] as const;
export const CATEGORY_ITEM_CODES = [
  'PREF_TASK_CARE',
  'PREF_TASK_EDUCATION',
  'PREF_TASK_GUIDE',
  'PREF_TASK_MEAL',
  'PREF_TASK_CLEANING',
  'PREF_TASK_CRAFT',
  'PREF_TASK_DELIVERY',
] as const;
/** 추가 설명(textValue)을 받는 항목. COMMUTE_CONSTRAINT는 0002 마이그레이션에서 예/아니오로 바뀌었다. */
export const TEXT_ITEM_CODES = [
  'COMM_SERVICE_EXPERIENCE',
  'COLLAB_EXPERIENCE',
  'TOOL_OTHER',
  'ENV_OTHER',
] as const;
/** 앞 항목이 이 값이면 딸린 항목을 묻지 않는다 (명세 4.6). */
export const DEPENDENT_ITEMS: Record<
  string,
  { skipLevel: number; child: string }
> = {
  POSTURE_STANDING: { skipLevel: 0, child: 'POSTURE_STANDING_DURATION' },
  POSTURE_SITTING: { skipLevel: 0, child: 'POSTURE_SITTING_DURATION' },
  POSTURE_BENDING: { skipLevel: 0, child: 'POSTURE_BENDING_DURATION' },
  CARRY_WEIGHT: { skipLevel: 0, child: 'CARRY_REPEAT' },
};

const str: SchemaObject = { type: 'string' };
const bool: SchemaObject = { type: 'boolean' };
const timestamp: SchemaObject = { type: 'string', format: 'date-time' };
const text = (maxLength: number): SchemaObject => ({
  type: 'string',
  maxLength,
});
const required = (maxLength: number): SchemaObject => ({
  ...text(maxLength),
  minLength: 1,
  pattern: '\\S',
});
const enumeration = (values: readonly string[]): SchemaObject => ({
  type: 'string',
  enum: [...values],
});
const nullable = (schema: SchemaObject): SchemaObject => ({
  ...schema,
  nullable: true,
  ...(schema.enum ? { enum: [...schema.enum, null] } : {}),
});
const array = (
  items: SchemaObject,
  extra: SchemaObject = {},
): SchemaObject => ({
  type: 'array',
  items,
  ...extra,
});
const date: SchemaObject = {
  type: 'string',
  pattern: '^\\d{4}-\\d{2}-\\d{2}$',
  example: '1955-03-02',
};

// ---------------------------------------------------------------------
// 요청 본문
// ---------------------------------------------------------------------

const basicFields = {
  name: required(50),
  birthDate: nullable({ ...date, description: '한국 시간 기준 과거 날짜' }),
  postalCode: nullable(text(10)),
  address: nullable(text(200)),
  addressDetail: nullable(text(100)),
  emergencyContactRelation: nullable(text(30)),
  emergencyContactPhone: nullable({
    type: 'string',
    pattern: '^[0-9-]{9,14}$',
    description: '하이픈을 뺀 숫자 9~11자리로 저장합니다.',
  }),
  educationLevel: nullable(enumeration(EDUCATION_LEVELS)),
  householdType: nullable(enumeration(HOUSEHOLD_TYPES)),
  programType: nullable(enumeration(PROGRAM_TYPES)),
  hasPriorParticipation: nullable(bool),
  priorParticipationNote: nullable({
    ...text(255),
    description: 'hasPriorParticipation이 false면 null로 저장합니다.',
  }),
  availableFrom: nullable(date),
  preferredTaskNote: nullable(text(500)),
  avoidedTaskNote: nullable(text(500)),
};
export const basicInfoBody: SchemaObject = {
  ...objectSchema(basicFields, []),
  example: { name: '김영숙' },
};

export const consentsBody: SchemaObject = {
  ...objectSchema(
    {
      aiProcessing: bool,
      optionalInfo: bool,
      adminInfo: bool,
      publicProfile: bool,
    },
    [],
  ),
  description: '보낸 항목만 바뀝니다. 하나 이상 보내야 합니다.',
  example: { aiProcessing: true },
};

export const regionsBody: SchemaObject = {
  ...objectSchema({
    regionAny: { ...bool, description: '어디든 괜찮아요' },
    regionIds: array(idSchema, {
      maxItems: 100,
      description: 'regionAny가 true면 빈 배열이어야 합니다.',
    }),
  }),
  example: { regionAny: false, regionIds: ['1', '3'] },
};

export const answersBody: SchemaObject = {
  ...objectSchema({
    answers: array(
      objectSchema(
        {
          itemCode: required(40),
          level: { type: 'integer', minimum: 0, maximum: 127 },
          textValue: nullable({
            ...text(1000),
            description: `모든 항목에서 선택. 화면에서 입력칸을 띄우는 항목은 hasText=true(${TEXT_ITEM_CODES.join(', ')})입니다. level 0이면 null로 저장합니다.`,
          }),
          source: { ...enumeration(SELF_ANSWER_SOURCES), default: 'SELF' },
        },
        ['itemCode', 'level'],
      ),
      { minItems: 1, maxItems: 85 },
    ),
  }),
  example: {
    answers: [
      { itemCode: 'WORK_SLOT_MORNING', level: 1 },
      { itemCode: 'WORK_SLOT_AFTERNOON', level: 0 },
      { itemCode: 'WORK_SLOT_EVENING', level: 0 },
      { itemCode: 'WALK_STAIRS', level: 1, source: 'INTERVIEW' },
    ],
  },
};

export const interviewBody: SchemaObject = {
  ...objectSchema({
    questionCode: enumeration(SPEAKING_QUESTIONS),
    inputMode: enumeration(INTERVIEW_INPUT_MODES),
    rawText: required(5000),
  }),
  example: {
    questionCode: 'ROLE',
    inputMode: 'VOICE',
    rawText: '학교 급식실에서 일했어요.',
  },
};

const experienceInput = {
  experienceType: enumeration(EXPERIENCE_TYPES),
  title: required(100),
  organizationName: nullable(text(100)),
  periodRange: nullable({
    ...enumeration(EXPERIENCE_PERIOD_RANGES),
    description: 'CAREER·LIFE만',
  }),
  acquiredYear: nullable({
    type: 'integer',
    minimum: 1940,
    maximum: 9999,
    description: '1940~올해. EDUCATION·LICENSE만',
  }),
  periodNote: nullable({ ...text(100), description: 'EDUCATION만' }),
  description: nullable(text(2000)),
  skills: nullable(text(500)),
  categoryItemCode: nullable(enumeration(CATEGORY_ITEM_CODES)),
  source: { ...enumeration(SELF_EXPERIENCE_SOURCES), default: 'SELF' },
  interviewId: nullable({
    ...idSchema,
    description: 'source가 INTERVIEW일 때만. 본인 인터뷰 ID',
  }),
};
export const experienceCreateItem = objectSchema(experienceInput, [
  'experienceType',
  'title',
]);
export const experiencesCreateBody: SchemaObject = {
  ...objectSchema({
    experiences: array(experienceCreateItem, { minItems: 1, maxItems: 20 }),
  }),
  example: {
    experiences: [
      {
        experienceType: 'LICENSE',
        title: '요양보호사 1급',
        organizationName: '대전광역시',
        acquiredYear: 2018,
      },
    ],
  },
};
const {
  experienceType: _type,
  source: _source,
  interviewId: _interview,
  ...patchable
} = experienceInput;
export const experiencePatchBody: SchemaObject = {
  ...objectSchema(patchable, []),
  description:
    '보낸 키만 바뀝니다. 하나 이상 보내야 합니다. 유형·출처·인터뷰는 바꿀 수 없습니다.',
  example: { description: '재료 손질, 배식, 뒷정리' },
};

// ---------------------------------------------------------------------
// 응답
// ---------------------------------------------------------------------

export const completenessSchema = objectSchema({
  isComplete: bool,
  percent: {
    type: 'integer',
    minimum: 0,
    maximum: 100,
    description:
      '프로필 완성도. completedCount / requiredCount를 내림한 백분율. 모두 채워야 100',
  },
  requiredCount: {
    type: 'integer',
    minimum: 1,
    description: '필수 기본정보 3개 + 필수 문항 수',
  },
  completedCount: { type: 'integer', minimum: 0 },
  missingBasicInfo: array(enumeration(['birthDate', 'address', 'programType'])),
  missingFields: array(str),
});
const completenessExample = {
  isComplete: false,
  percent: 73,
  requiredCount: 19,
  completedCount: 14,
  missingBasicInfo: ['birthDate', 'address', 'programType'],
  missingFields: ['COMMUTE', 'WALKING'],
};

const basicInfoSchema = objectSchema({
  ...basicFields,
  name: nullable(str),
  phone: str,
});
const basicInfoExample = {
  name: '김영숙',
  phone: '01012345678',
  birthDate: null,
  postalCode: null,
  address: null,
  addressDetail: null,
  emergencyContactRelation: null,
  emergencyContactPhone: null,
  educationLevel: null,
  householdType: null,
  programType: null,
  hasPriorParticipation: null,
  priorParticipationNote: null,
  availableFrom: null,
  preferredTaskNote: null,
  avoidedTaskNote: null,
};

const consent = objectSchema({ agreed: bool, agreedAt: nullable(timestamp) });
const consentsSchema = objectSchema({
  aiProcessing: consent,
  optionalInfo: consent,
  adminInfo: consent,
  publicProfile: consent,
});
const consentsExample = {
  aiProcessing: { agreed: true, agreedAt: '2026-11-24T01:15:00.000Z' },
  optionalInfo: { agreed: false, agreedAt: null },
  adminInfo: { agreed: false, agreedAt: null },
  publicProfile: { agreed: false, agreedAt: null },
};

const workRegionSchema = objectSchema({
  regionAny: bool,
  regionIds: array(idSchema),
});
const workRegionExample = { regionAny: false, regionIds: ['1', '3'] };

const answerSchema = objectSchema({
  itemCode: str,
  level: { type: 'integer', minimum: 0 },
  textValue: nullable(str),
  source: enumeration(ANSWER_SOURCES),
  updatedAt: timestamp,
});

export const experienceSchema = objectSchema({
  id: idSchema,
  experienceType: enumeration(EXPERIENCE_TYPES),
  title: str,
  organizationName: nullable(str),
  periodRange: nullable(enumeration(EXPERIENCE_PERIOD_RANGES)),
  acquiredYear: nullable({ type: 'integer' }),
  periodNote: nullable(str),
  description: nullable(str),
  skills: nullable(str),
  categoryItemCode: nullable(str),
  hasFile: bool,
  source: enumeration(EXPERIENCE_SOURCES),
  interviewId: nullable(idSchema),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export const experienceExample = {
  id: '7',
  experienceType: 'LICENSE',
  title: '요양보호사 1급',
  organizationName: '대전광역시',
  periodRange: null,
  acquiredYear: 2018,
  periodNote: null,
  description: null,
  skills: null,
  categoryItemCode: null,
  hasFile: false,
  source: 'SELF',
  interviewId: null,
  createdAt: '2026-11-24T01:40:00.000Z',
  updatedAt: '2026-11-24T01:40:00.000Z',
};

const withExample = (schema: SchemaObject, example: object): SchemaObject => ({
  ...schema,
  example,
});

export const questionsResponse = withExample(
  objectSchema({
    fields: array(
      objectSchema({
        code: str,
        name: str,
        category: str,
        isRequired: bool,
        questions: array(
          objectSchema({
            questionCode: str,
            responseType: enumeration(PROFILE_ITEM_RESPONSE_TYPES),
            items: array(
              objectSchema({
                code: str,
                label: str,
                hasText: {
                  ...bool,
                  description: 'textValue로 추가 설명을 받는 항목',
                },
                options: array(
                  objectSchema({ level: { type: 'integer' }, label: str }),
                ),
              }),
            ),
          }),
        ),
      }),
    ),
  }),
  {
    fields: [
      {
        code: 'WALKING',
        name: '보행·이동',
        category: '신체활동·작업 자세',
        isRequired: true,
        questions: [
          {
            questionCode: 'WALK_DURATION',
            responseType: 'SINGLE_CHOICE',
            items: [
              {
                code: 'WALK_DURATION',
                label: '쉬지 않고 걷기 편한 시간',
                hasText: false,
                options: [
                  { level: 1, label: '10분 이내' },
                  { level: 2, label: '10~30분' },
                  { level: 3, label: '30분 이상' },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
);

export const regionsResponse = withExample(
  objectSchema({
    regions: array(
      objectSchema({ id: idSchema, sido: str, sigungu: str, dong: str }),
    ),
  }),
  { regions: [{ id: '1', sido: '대전광역시', sigungu: '중구', dong: '' }] },
);

export const profileResponse = withExample(
  objectSchema({
    profileId: nullable(idSchema),
    basicInfo: basicInfoSchema,
    consents: consentsSchema,
    workRegion: workRegionSchema,
    answers: array(answerSchema),
    experiences: array(experienceSchema),
    completeness: completenessSchema,
  }),
  {
    profileId: '12',
    basicInfo: basicInfoExample,
    consents: consentsExample,
    workRegion: workRegionExample,
    answers: [
      {
        itemCode: 'WORK_DAY_MON',
        level: 1,
        textValue: null,
        source: 'SELF',
        updatedAt: '2026-11-24T01:20:00.000Z',
      },
    ],
    experiences: [experienceExample],
    completeness: completenessExample,
  },
);

export const basicInfoResponse = withExample(
  objectSchema({
    profileId: idSchema,
    basicInfo: basicInfoSchema,
    completeness: completenessSchema,
  }),
  {
    profileId: '12',
    basicInfo: basicInfoExample,
    completeness: completenessExample,
  },
);

export const consentsResponse = withExample(
  objectSchema({ consents: consentsSchema }),
  { consents: consentsExample },
);

export const workRegionResponse = withExample(
  objectSchema({
    workRegion: workRegionSchema,
    completeness: completenessSchema,
  }),
  { workRegion: workRegionExample, completeness: completenessExample },
);

export const answersResponse = withExample(
  objectSchema({
    savedCount: { type: 'integer', minimum: 1 },
    completeness: completenessSchema,
  }),
  { savedCount: 4, completeness: completenessExample },
);

export const interviewStateResponse = withExample(
  objectSchema({
    hasName: bool,
    aiConsent: bool,
    speakingQuestions: array(
      objectSchema({
        questionCode: enumeration(SPEAKING_QUESTIONS),
        answered: bool,
        interviewId: nullable(idSchema),
        extractStatus: nullable(enumeration(INTERVIEW_EXTRACT_STATUSES)),
      }),
    ),
    nextQuestionCode: nullable(str),
    completeness: completenessSchema,
  }),
  {
    hasName: true,
    aiConsent: true,
    speakingQuestions: [
      {
        questionCode: 'ROLE',
        answered: true,
        interviewId: '31',
        extractStatus: 'PENDING',
      },
      {
        questionCode: 'STORY',
        answered: false,
        interviewId: null,
        extractStatus: null,
      },
      {
        questionCode: 'TASKS',
        answered: false,
        interviewId: null,
        extractStatus: null,
      },
    ],
    nextQuestionCode: 'COMMUTE_MAX_TIME',
    completeness: completenessExample,
  },
);

export const interviewCreatedResponse = withExample(
  objectSchema({
    id: idSchema,
    questionCode: enumeration(SPEAKING_QUESTIONS),
    inputMode: enumeration(INTERVIEW_INPUT_MODES),
    extractStatus: enumeration(INTERVIEW_EXTRACT_STATUSES),
    createdAt: timestamp,
  }),
  {
    id: '31',
    questionCode: 'ROLE',
    inputMode: 'VOICE',
    extractStatus: 'PENDING',
    createdAt: '2026-11-24T01:30:00.000Z',
  },
);

export const experiencesResponse = withExample(
  objectSchema({ experiences: array(experienceSchema) }),
  { experiences: [experienceExample] },
);
export const experiencesCreatedResponse = withExample(
  objectSchema({
    experiences: array(experienceSchema),
    completeness: completenessSchema,
  }),
  { experiences: [experienceExample], completeness: completenessExample },
);
export const experienceUpdatedResponse = withExample(
  objectSchema({
    experience: experienceSchema,
    completeness: completenessSchema,
  }),
  { experience: experienceExample, completeness: completenessExample },
);
export const completenessResponse = withExample(
  objectSchema({ completeness: completenessSchema }),
  { completeness: completenessExample },
);
