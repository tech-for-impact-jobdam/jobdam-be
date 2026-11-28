import { applyDecorators } from '@nestjs/common';
import {
  ApiBody,
  ApiHeader,
  ApiOkResponse,
  ApiParam,
  type SchemaObject,
} from '@nestjs/swagger';
import { authErrorResponse } from '../auth/auth.swagger.js';
import {
  APPLICATION_STATUSES,
  ASSIGNMENT_STATUSES,
  ASSIGNMENT_REJECT_REASONS,
} from '../db/enums.js';

const text: SchemaObject = { type: 'string' };
const id: SchemaObject = { ...text, pattern: '^[1-9][0-9]*$' };
const optionalText = { ...text, nullable: true };
const date = { ...text, format: 'date-time' };
const values = (...codes: string[]): SchemaObject => ({ ...text, enum: codes });
function object(properties: Record<string, SchemaObject>): SchemaObject {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}
const snapshot = {
  ...object({
    id,
    title: text,
    description: optionalText,
    address: optionalText,
    addressDetail: optionalText,
    workDays: { type: 'array', items: text },
    workStartTime: optionalText,
    workEndTime: optionalText,
    payAmount: { type: 'number', nullable: true },
    payType: values('MONTHLY', 'HOURLY'),
    payNote: optionalText,
    supportNote: optionalText,
  }),
  nullable: true,
};
const status = values('PROPOSED', 'ACCEPTED', 'REJECTED', 'CANCELED');
const param = ApiParam({ name: 'offerId', schema: id, example: '91' });
const notFound = authErrorResponse(
  404,
  '미발송·타인 제안 또는 존재하지 않는 ID',
  'NOT_FOUND',
);
const summaryExample = {
  homeState: 'OFFERED',
  displayName: '예시 어르신',
  applicationStatus: 'SELECTED',
  assignmentStatus: 'PENDING',
  offer: {
    id: '91',
    title: '도서 정리',
    status: 'PROPOSED',
    jobSnapshot: null,
  },
};
const detailExample = {
  id: '91',
  jobId: '31',
  status: 'PROPOSED',
  proposedAt: '2026-11-24T01:00:00.000Z',
  respondedAt: null,
  proposalNote: '안내데스크로 오세요.',
  rejectReason: null,
  jobSnapshot: null,
};
export function SummaryDocs() {
  return ApiOkResponse({
    description:
      '확정·발송·심사·프로필 순으로 표시합니다. 운영 일정 연결 전에는 선발 후 제안이 없으면 PROFILE입니다.',
    schema: {
      ...object({
        homeState: values(
          'CONFIRMED',
          'OFFERED',
          'WAITING_ASSIGNMENT',
          'UNDER_REVIEW',
          'PROFILE',
        ),
        displayName: text,
        applicationStatus: values(...APPLICATION_STATUSES),
        assignmentStatus: values(...ASSIGNMENT_STATUSES),
        offer: {
          ...object({
            id,
            title: text,
            status: values('PROPOSED', 'ACCEPTED'),
            jobSnapshot: snapshot,
          }),
          nullable: true,
        },
      }),
      example: summaryExample,
    },
  });
}
export function DetailDocs() {
  return applyDecorators(
    param,
    notFound,
    ApiOkResponse({
      description:
        '제안 발송 당시의 근무조건. 스냅샷이 없는 기존 제안은 null입니다.',
      schema: {
        ...object({
          id,
          jobId: id,
          status,
          proposedAt: date,
          respondedAt: { ...date, nullable: true },
          proposalNote: optionalText,
          rejectReason: {
            ...optionalText,
            description:
              '직접 입력한 사유는 본문을, 선택한 사유는 코드를 반환합니다.',
          },
          jobSnapshot: snapshot,
        }),
        example: detailExample,
      },
    }),
  );
}
export function ResponseDocs() {
  return applyDecorators(
    param,
    notFound,
    ApiHeader({
      name: 'Idempotency-Key',
      required: true,
      description: '동일 요청 재시도 시 같은 키를 보냅니다.',
    }),
    ApiBody({
      schema: {
        oneOf: [
          object({
            decision: values('ACCEPT'),
            conditionsRead: { type: 'boolean', enum: [true] },
          }),
          object({
            decision: values('REJECT'),
            rejectReason: {
              ...text,
              minLength: 1,
              maxLength: 255,
              description:
                '선택 코드(' +
                ASSIGNMENT_REJECT_REASONS.join(', ') +
                ') 또는 직접 입력한 사유. 직접 입력은 OTHER와 메모로 보관합니다.',
            },
          }),
        ],
      },
      examples: {
        accept: { value: { decision: 'ACCEPT', conditionsRead: true } },
        reject: {
          value: {
            decision: 'REJECT',
            rejectReason: '출근 시간이 맞지 않습니다.',
          },
        },
        rejectCommute: {
          value: { decision: 'REJECT', rejectReason: 'COMMUTE' },
        },
      },
    }),
    authErrorResponse(
      409,
      '키 재사용 충돌 또는 다른 응답·기관 종료가 먼저 반영됐습니다.',
      'IDEMPOTENCY_KEY_CONFLICT',
      'OFFER_ALREADY_CLOSED',
    ),
    authErrorResponse(
      422,
      '요청 키·근무조건 확인·거절 사유를 확인하세요.',
      'VALIDATION_ERROR',
    ),
    ApiOkResponse({
      description: '배정 행과 프로필에 반영한 최초 응답',
      schema: {
        ...object({
          offerId: id,
          status: values('ACCEPTED', 'REJECTED'),
          assignmentStatus: values('CONFIRMED', 'UNASSIGNED'),
          respondedAt: date,
        }),
        example: {
          offerId: '91',
          status: 'ACCEPTED',
          assignmentStatus: 'CONFIRMED',
          respondedAt: '2026-11-25T00:00:00.000Z',
        },
      },
    }),
  );
}
