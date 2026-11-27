import { applyDecorators } from '@nestjs/common';
import {
  ApiBody,
  ApiParam,
  ApiQuery,
  ApiResponse,
  type SchemaObject,
} from '@nestjs/swagger';
import {
  detailSchema,
  idSchema,
  objectSchema,
} from '../org-jobs/org-jobs.contract.js';

const str: SchemaObject = { type: 'string' };
const bool: SchemaObject = { type: 'boolean' };
const { jobType: _jobType, ...jobFields } = detailSchema.properties as Record<
  string,
  SchemaObject
>;
const card = objectSchema({
  id: idSchema,
  title: jobFields.title,
  programType: jobFields.programType,
  description: jobFields.description,
  regionId: idSchema,
  workDays: jobFields.workDays,
  timeSlot: jobFields.timeSlot,
  remaining: jobFields.remaining,
  regionLabel: str,
  interested: bool,
});
const cardExample = {
  id: '31',
  title: '복지관 안내',
  programType: 'PUBLIC_SERVICE',
  description: '방문객 안내와 접수 보조',
  regionId: '1',
  workDays: ['MON', 'WED'],
  timeSlot: 'MORNING',
  remaining: 1,
  regionLabel: '대전광역시 중구',
  interested: false,
};
const { regionLabel: _regionLabel, ...common } = cardExample;
const detailExample = {
  ...common,
  organizationId: '12',
  jobCategory: '안내',
  postalCode: null,
  address: '예시로 12',
  addressDetail: '1층',
  workStartTime: '09:00:00',
  workEndTime: '12:00:00',
  monthlyHours: 24,
  scheduleNote: null,
  payType: 'MONTHLY',
  payAmount: null,
  payNote: '기관 확인',
  supportNote: '중간 휴식 가능',
  qualificationNote: null,
  capacity: 8,
  occupiedCount: 2,
  status: 'OPEN',
  createdAt: '2026-11-24T01:00:00.000Z',
  updatedAt: '2026-11-24T01:00:00.000Z',
  requirements: [
    { profileItemId: '22', requirementLevel: 'REQUIRED', requiredLevel: 1 },
  ],
  pending: 1,
  confirmed: 3,
};
const param = () =>
  ApiParam({ name: 'jobId', schema: idSchema, example: '31' });
const errorInfo = {
  401: ['UNAUTHENTICATED', '로그인이 필요합니다.'],
  403: ['FORBIDDEN', '시니어 계정이 필요합니다.'],
  404: ['NOT_FOUND', '일자리를 찾을 수 없습니다.'],
  422: ['VALIDATION_ERROR', '입력한 값을 확인해 주세요.'],
} as const;

function error(status: keyof typeof errorInfo) {
  const [code, message] = errorInfo[status];
  const details =
    status === 422
      ? objectSchema({
          fieldErrors: {
            type: 'array',
            items: objectSchema({ field: str, reason: str }),
          },
        })
      : objectSchema({});
  return ApiResponse({
    status,
    description: message,
    schema: {
      ...objectSchema({
        code: { type: 'string', enum: [code] },
        message: str,
        details,
        requestId: str,
      }),
      example: {
        code,
        message,
        details:
          status === 422
            ? {
                fieldErrors: [
                  {
                    field: 'interestOnly',
                    reason: '허용된 값과 필수 조건을 확인해 주세요.',
                  },
                ],
              }
            : {},
        requestId: 'req_example_01',
      },
    },
  });
}
export const ListDocs = () =>
  applyDecorators(
    ApiQuery({
      name: 'interestOnly',
      required: false,
      schema: { type: 'boolean', default: false },
      description: 'true는 로그인한 시니어의 관심 일자리만 조회합니다.',
    }),
    ApiQuery({
      name: 'limit',
      required: false,
      schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
    }),
    ApiQuery({
      name: 'cursor',
      required: false,
      type: String,
      description:
        'ID 내림차순. 다음 페이지에 nextCursor를 전달하고 필터 변경 시 생략합니다.',
    }),
    ApiResponse({
      status: 200,
      description:
        '모집 중인 일자리. 비로그인·다른 역할은 interested가 false입니다.',
      schema: {
        ...objectSchema({
          items: { type: 'array', items: card },
          nextCursor: { type: 'string', nullable: true },
        }),
        example: { items: [cardExample], nextCursor: null },
      },
    }),
    error(401),
    error(403),
    error(422),
  );
export const DetailDocs = () =>
  applyDecorators(
    param(),
    error(404),
    ApiResponse({
      status: 200,
      description:
        'OPEN 일자리 상세. pending은 PROPOSED, confirmed는 ACCEPTED입니다. remaining은 기배치 및 세 점유 상태를 차감합니다.',
      schema: {
        ...objectSchema({ ...jobFields, interested: bool }),
        example: detailExample,
      },
    }),
  );
export const RegisterDocs = () =>
  applyDecorators(
    param(),
    error(401),
    error(403),
    error(404),
    ApiBody({ required: false, schema: { ...objectSchema({}), example: {} } }),
    ApiResponse({
      status: 200,
      description: '본인 관심을 등록합니다. 재등록도 같은 응답입니다.',
      schema: {
        ...objectSchema({
          jobId: idSchema,
          interested: { type: 'boolean', enum: [true] },
        }),
        example: { jobId: '31', interested: true },
      },
    }),
  );
export const RemoveDocs = () =>
  applyDecorators(
    param(),
    error(401),
    error(403),
    error(404),
    ApiResponse({
      status: 204,
      description:
        'OPEN·CLOSED 일자리의 본인 관심을 해제합니다. 이미 해제했어도 본문 없이 성공합니다.',
    }),
  );
