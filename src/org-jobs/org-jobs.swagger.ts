import { applyDecorators } from '@nestjs/common';
import {
  ApiBody,
  ApiParam,
  ApiQuery,
  ApiResponse,
  type SchemaObject,
} from '@nestjs/swagger';
import { PARTICIPATION_TYPES } from '../db/enums.js';
import {
  createSchema,
  detailSchema,
  idSchema,
  listSchema,
  objectSchema,
  patchSchema,
  savedSchema,
} from './org-jobs.contract.js';

const example = {
  title: '복지관 안내',
  jobCategory: '안내',
  jobType: 'TYPE_2',
  programType: 'PUBLIC_SERVICE',
  description: '방문객 안내와 접수 보조',
  regionId: '1',
  postalCode: null,
  address: '예시로 12',
  addressDetail: '1층',
  workDays: ['MON', 'WED'],
  timeSlot: 'MORNING',
  workStartTime: '09:00:00',
  workEndTime: '12:00:00',
  monthlyHours: 24,
  scheduleNote: null,
  payAmount: null,
  payType: 'MONTHLY',
  payNote: '기관 확인',
  supportNote: '중간 휴식 가능',
  qualificationNote: null,
  capacity: 8,
  occupiedCount: 2,
  status: 'OPEN',
  requirements: [
    { profileItemId: '22', requirementLevel: 'REQUIRED', requiredLevel: 1 },
  ],
};
const counts = { pending: 1, confirmed: 3, remaining: 1 };
const listItem = {
  id: '31',
  title: '복지관 안내',
  jobCategory: '안내',
  jobType: 'TYPE_2',
  programType: 'PUBLIC_SERVICE',
  regionId: '1',
  workDays: ['MON', 'WED'],
  timeSlot: 'MORNING',
  status: 'OPEN',
  capacity: 8,
  occupiedCount: 2,
  pending: 1,
  confirmed: 3,
  remaining: 1,
};
const detail = {
  ...example,
  id: '31',
  organizationId: '12',
  createdAt: '2026-11-24T10:00:00+09:00',
  updatedAt: '2026-11-24T10:00:00+09:00',
  ...counts,
};
const errors = {
  401: ['UNAUTHENTICATED', '로그인이 필요합니다.'],
  403: ['FORBIDDEN', '기관 담당자 권한이 필요합니다.'],
  404: ['NOT_FOUND', '일자리를 찾을 수 없습니다.'],
  409: [
    'ACTIVE_ASSIGNMENT',
    '진행 중인 배정이 있어 근무조건을 변경할 수 없습니다.',
  ],
  422: ['VALIDATION_ERROR', '입력한 값을 확인해 주세요.'],
} as const;
const string: SchemaObject = { type: 'string' };
export function ApiJobErrors(...statuses: (keyof typeof errors)[]) {
  return applyDecorators(
    ...statuses.map((status) => {
      const [code, message] = errors[status];
      const details =
        status === 422
          ? objectSchema({
              fieldErrors: {
                type: 'array',
                items: objectSchema({ field: string, reason: string }),
              },
            })
          : objectSchema({});
      const schema = objectSchema({
        code: { type: 'string', enum: [code] },
        message: string,
        details,
        requestId: string,
      });
      return ApiResponse({
        status,
        description: message,
        schema: {
          ...schema,
          example: {
            code,
            message,
            details:
              status === 422
                ? {
                    fieldErrors: [
                      {
                        field: 'jobType',
                        reason: '허용된 값과 필수 조건을 확인해 주세요.',
                      },
                    ],
                  }
                : {},
            requestId: 'req_example_01',
          },
        },
      });
    }),
  );
}
export const JobIdParam = () =>
  ApiParam({
    name: 'jobId',
    schema: idSchema,
    description: '소속 기관의 일자리 ID',
    example: '31',
  });
export const ListJobsDocs = () =>
  applyDecorators(
    ApiQuery({
      name: 'q',
      required: false,
      type: String,
      description: '일자리명 또는 수행 업무 검색',
    }),
    ApiQuery({
      name: 'jobType',
      required: false,
      enum: [...PARTICIPATION_TYPES],
    }),
    ApiQuery({
      name: 'hasVacancy',
      required: false,
      type: Boolean,
      description: 'true는 잔여 정원 > 0, false는 잔여 정원 = 0',
    }),
    ApiQuery({
      name: 'cursor',
      required: false,
      type: String,
      description:
        'ID 내림차순. 다음 페이지는 nextCursor를 사용하고 필터 변경 시 생략합니다.',
    }),
    ApiQuery({
      name: 'limit',
      required: false,
      schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
    }),
    ApiResponse({
      status: 200,
      description:
        '소속 기관의 일자리 목록. pending은 PROPOSED, confirmed는 ACCEPTED입니다. remaining은 기배치 및 세 점유 상태를 모두 차감합니다.',
      schema: {
        ...listSchema,
        example: { items: [listItem], nextCursor: null },
      },
    }),
    ApiJobErrors(422),
  );
export const DetailJobDocs = () =>
  applyDecorators(
    JobIdParam(),
    ApiJobErrors(404),
    ApiResponse({
      status: 200,
      description: '요구조건과 배정 집계가 포함된 일자리 상세',
      schema: { ...detailSchema, example: detail },
    }),
  );
export const CreateJobDocs = () =>
  applyDecorators(
    ApiBody({ schema: { ...createSchema, example } }),
    ApiJobErrors(422),
    ApiResponse({
      status: 201,
      description:
        '등록한 일자리. 생략한 status는 OPEN, occupiedCount는 0, payType은 MONTHLY입니다.',
      schema: {
        ...savedSchema,
        example: { id: '31', status: 'OPEN', remaining: 6 },
      },
    }),
  );
export const PatchJobDocs = () =>
  applyDecorators(
    JobIdParam(),
    ApiBody({
      schema: {
        ...patchSchema,
        example: {
          capacity: 9,
          jobType: 'TYPE_2',
          scheduleNote: null,
          requirements: [
            {
              profileItemId: '22',
              requirementLevel: 'REQUIRED',
              requiredLevel: 1,
            },
          ],
        },
      },
    }),
    ApiJobErrors(404, 409, 422),
    ApiResponse({
      status: 200,
      description:
        '변경된 상태와 잔여 정원. 모집 종료만으로 기존 배정은 바뀌지 않습니다.',
      schema: {
        ...savedSchema,
        example: { id: '31', status: 'OPEN', remaining: 7 },
      },
    }),
  );
