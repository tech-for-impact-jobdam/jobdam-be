import { applyDecorators } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiBody,
  ApiQuery,
  ApiParam,
  type SchemaObject,
} from '@nestjs/swagger';
import {
  APPLICATION_STATUSES,
  ASSIGNMENT_STATUSES,
  ELIGIBILITY_STATUSES,
  PARTICIPATION_TYPES,
  PROGRAM_TYPES,
  EXPERIENCE_TYPES,
  EXPERIENCE_SOURCES,
  ANSWER_SOURCES,
} from '../db/enums.js';
import {
  objectSchema as obj,
  idSchema,
} from '../org-jobs/org-jobs.contract.js';
import { authErrorResponse } from '../auth/auth.swagger.js';
const invalidInput = () =>
  authErrorResponse(
    422,
    '필터·탭·선발 입력값이 올바르지 않습니다.',
    'VALIDATION_ERROR',
  );
const missingSenior = () =>
  authErrorResponse(
    404,
    '소속 클럽에서 시니어를 찾을 수 없습니다.',
    'NOT_FOUND',
  );
import { sections, states } from './org-seniors.input.js';
const str: SchemaObject = { type: 'string' },
  bool: SchemaObject = { type: 'boolean' },
  integer: SchemaObject = { type: 'integer' };
const en = (values: readonly string[]): SchemaObject => ({
  type: 'string',
  enum: [...values],
});
const arr = (items: SchemaObject): SchemaObject => ({ type: 'array', items });
const maybe = (s: SchemaObject): SchemaObject => ({
  ...s,
  nullable: true,
  ...(s.enum ? { enum: [...s.enum, null] } : {}),
});
const ok = (description: string, schema: SchemaObject, example: unknown) =>
  ApiOkResponse({ description, schema: { ...schema, example } });
const profile = {
  seniorId: idSchema,
  name: str,
  participationType: maybe(en(PARTICIPATION_TYPES)),
};
const selection = {
  applicationStatus: en(APPLICATION_STATUSES),
  eligibilityStatus: en(ELIGIBILITY_STATUSES),
};
const sample = { seniorId: '12', name: '한봄결', participationType: 'TYPE_1' };
const saved = {
  seniorId: '12',
  applicationStatus: 'SELECTED',
  eligibilityStatus: 'ELIGIBLE',
};
const param = () =>
  ApiParam({ name: 'seniorId', schema: idSchema, example: '12' });
const strings = (name: string, values: readonly string[], required = false) =>
  ApiQuery({ name, enum: [...values], required });
export const MeDocs = () =>
  ok(
    '담당자와 소속 클럽, 약관 동의 현황',
    obj({
      name: str,
      organizationName: str,
      consents: obj({ terms: bool, privacy: bool, marketing: bool }),
    }),
    {
      name: '예시 담당자',
      organizationName: '예시 시니어클럽',
      consents: { terms: true, privacy: true, marketing: false },
    },
  );
export const DashboardDocs = () =>
  ok(
    '같은 조회 시점의 배정·정원·문의 집계. 완료 탭은 completed와 closed의 합입니다.',
    obj({
      organization: obj({ name: str }),
      assignments: maybe(
        obj({ pending: integer, confirmed: integer, unassigned: integer }),
      ),
      jobs: obj({ remaining: integer }),
      inquiries: obj({
        total: integer,
        unread: integer,
        received: integer,
        inProgress: integer,
        completed: integer,
        closed: integer,
      }),
      recentOffers: arr(
        obj({
          name: str,
          status: en(['PROPOSED', 'ACCEPTED', 'REJECTED', 'CANCELED']),
        }),
      ),
    }),
    {
      organization: { name: '예시 시니어클럽' },
      assignments: { pending: 1, confirmed: 3, unassigned: 2 },
      jobs: { remaining: 1 },
      inquiries: {
        total: 5,
        unread: 1,
        received: 2,
        inProgress: 1,
        completed: 1,
        closed: 1,
      },
      recentOffers: [{ name: '한봄결', status: 'PROPOSED' }],
    },
  );
export const ListDocs = () =>
  applyDecorators(
    ApiQuery({
      name: 'q',
      required: false,
      description: '이름 또는 경력에 포함된 문자열',
    }),
    strings('participationType', PARTICIPATION_TYPES),
    strings('applicationStatus', APPLICATION_STATUSES),
    strings('assignmentStatus', ASSIGNMENT_STATUSES),
    strings('profileState', states),
    ApiQuery({
      name: 'limit',
      required: false,
      schema: { type: 'integer', default: 10, minimum: 1, maximum: 100 },
    }),
    ApiQuery({
      name: 'cursor',
      required: false,
      description: '앞 페이지의 nextCursor',
    }),
    invalidInput(),
    ok(
      '소속 시니어 목록',
      obj({
        items: arr(
          obj({
            ...profile,
            experienceSummary: str,
            applicationStatus: selection.applicationStatus,
            profileState: en(states),
            assignmentStatus: en(ASSIGNMENT_STATUSES),
          }),
        ),
        nextCursor: maybe(str),
      }),
      {
        items: [
          {
            ...sample,
            experienceSummary: '문서 정리',
            applicationStatus: 'RECEIVED',
            profileState: 'COMPLETE',
            assignmentStatus: 'UNASSIGNED',
          },
        ],
        nextCursor: null,
      },
    ),
  );
const experience = obj({
  experienceType: en(EXPERIENCE_TYPES),
  title: str,
  description: maybe(str),
  skills: str,
});
const variants = [
  obj({
    ...profile,
    section: en(['WORK_PROFILE']),
    experiences: arr(experience),
    regionAny: bool,
    regionIds: arr(idSchema),
    preferredTaskNote: maybe(str),
    interestedJobIds: arr(idSchema),
  }),
  obj({
    seniorId: idSchema,
    section: en(['CONDITIONS']),
    answers: arr(
      obj({
        profileItemId: idSchema,
        level: integer,
        textValue: maybe(str),
        source: en(ANSWER_SOURCES),
      }),
    ),
  }),
  obj({
    ...profile,
    section: en(['ADMIN']),
    programType: maybe(en(PROGRAM_TYPES)),
    seniorSelection: maybe(integer),
    ...selection,
  }),
  obj({
    documents: arr(
      obj({
        experienceId: idSchema,
        experienceType: en(EXPERIENCE_TYPES),
        title: str,
        source: en(EXPERIENCE_SOURCES),
      }),
    ),
    sources: arr({
      oneOf: [
        obj({ experienceId: idSchema, source: en(EXPERIENCE_SOURCES) }),
        obj({ profileItemId: idSchema, source: en(ANSWER_SOURCES) }),
      ],
    }),
  }),
];
export const DetailDocs = () =>
  applyDecorators(
    param(),
    strings('section', sections, true),
    missingSenior(),
    invalidInput(),
    ApiOkResponse({
      description: '요청한 탭의 현재 값과 확정 출처',
      content: {
        'application/json': {
          schema: { oneOf: variants },
          examples: {
            WORK_PROFILE: {
              value: {
                ...sample,
                section: 'WORK_PROFILE',
                experiences: [],
                regionAny: true,
                regionIds: [],
                preferredTaskNote: null,
                interestedJobIds: [],
              },
            },
            CONDITIONS: {
              value: {
                seniorId: '12',
                section: 'CONDITIONS',
                answers: [
                  {
                    profileItemId: '20',
                    level: 1,
                    textValue: null,
                    source: 'INTERVIEW',
                  },
                ],
              },
            },
            ADMIN: {
              value: {
                ...sample,
                ...saved,
                section: 'ADMIN',
                programType: null,
                seniorSelection: null,
              },
            },
            EVIDENCE: { value: { documents: [], sources: [] } },
          },
        },
      },
    }),
  );
export const SelectionDocs = () =>
  applyDecorators(
    param(),
    missingSenior(),
    invalidInput(),
    ApiBody({
      schema: {
        ...obj(selection, []),
        minProperties: 1,
        example: { applicationStatus: 'SELECTED' },
      },
    }),
    ok(
      '변경 후 신청·자격 상태',
      obj({ seniorId: idSchema, ...selection }),
      saved,
    ),
  );

export const ConnectDocs = () =>
  ok(
    '중개기관 시스템 연결 결과. 소속 시니어의 참여 유형과 선발 점수를 임시 데이터로 배정합니다.',
    obj({
      connected: bool,
      updatedCount: integer,
      participationTypeCounts: obj({
        TYPE_1: integer,
        TYPE_2: integer,
        TYPE_3: integer,
      }),
      programTypeCounts: obj({
        PUBLIC_SERVICE: integer,
        COMPETENCY: integer,
        COMMUNITY: integer,
      }),
      scoreSummary: maybe(
        obj({ min: integer, max: integer, average: { type: 'number' } }),
      ),
    }),
    {
      connected: true,
      updatedCount: 4,
      participationTypeCounts: { TYPE_1: 1, TYPE_2: 1, TYPE_3: 2 },
      programTypeCounts: {
        PUBLIC_SERVICE: 1,
        COMPETENCY: 1,
        COMMUNITY: 2,
      },
      scoreSummary: { min: 85, max: 100, average: 94.5 },
    },
  );
