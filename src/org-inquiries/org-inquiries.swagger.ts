import { applyDecorators } from '@nestjs/common';
import {
  ApiBody,
  ApiParam,
  ApiQuery,
  ApiOkResponse,
  ApiResponse,
  type SchemaObject,
} from '@nestjs/swagger';
import { BUSINESS_INQUIRY_STATUSES } from '../db/enums.js';
import { filters, targets } from './org-inquiries.input.js';

function object(properties: Record<string, SchemaObject>): SchemaObject {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}
const text: SchemaObject = { type: 'string' };
const nullableText: SchemaObject = { ...text, nullable: true };
const date: SchemaObject = { ...text, format: 'date-time' };
const id: SchemaObject = { ...text, pattern: '^[1-9][0-9]*$' };
const status: SchemaObject = { ...text, enum: [...BUSINESS_INQUIRY_STATUSES] };
const n: SchemaObject = { type: 'integer', minimum: 0 };
const item = {
  id,
  companyName: text,
  seniorProfileId: { ...id, nullable: true },
  status,
  readAt: { ...date, nullable: true },
  createdAt: date,
};
const time = '2026-11-24T02:00:00.000Z';
const example = {
  id: '41',
  companyName: '예시 수요처',
  seniorProfileId: null,
  status: 'RECEIVED',
  readAt: null,
  createdAt: time,
};
const path = () => ApiParam({ name: 'inquiryId', schema: id, example: '41' });
export function ListDocs() {
  return applyDecorators(
    ApiQuery({
      name: 'status',
      enum: [...filters],
      required: false,
      description: 'DONE은 COMPLETED와 CLOSED를 함께 조회합니다.',
    }),
    ApiQuery({
      name: 'limit',
      required: false,
      schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
    }),
    ApiQuery({
      name: 'cursor',
      required: false,
      type: String,
      description: '같은 기관·필터의 nextCursor',
    }),
    ApiOkResponse({
      description:
        '지정·일반 문의를 최신순으로 조회합니다. counts는 필터 적용 전 집계입니다.',
      schema: {
        ...object({
          counts: object({
            total: n,
            received: n,
            inProgress: n,
            completed: n,
            closed: n,
          }),
          items: { type: 'array', items: object(item) },
          nextCursor: nullableText,
        }),
        example: {
          counts: {
            total: 1,
            received: 1,
            inProgress: 0,
            completed: 0,
            closed: 0,
          },
          items: [example],
          nextCursor: null,
        },
      },
    }),
  );
}
export function DetailDocs() {
  return applyDecorators(
    path(),
    ApiOkResponse({
      description: '접수 당시 회신처와 현재 기업명, 실제 처리 상태',
      schema: {
        ...object({
          ...item,
          businessProfileId: id,
          organizationId: { ...id, nullable: true },
          contactName: text,
          contactPhone: text,
          contactEmail: nullableText,
          supportRequested: { type: 'boolean' },
          content: text,
          readBy: { ...id, nullable: true },
          memo: nullableText,
          updatedAt: date,
        }),
        example: {
          ...example,
          businessProfileId: '8',
          organizationId: null,
          contactName: '예시 담당자',
          contactPhone: '00000003000',
          contactEmail: null,
          supportRequested: true,
          content: '오전 안내 업무 상담을 요청합니다.',
          readBy: null,
          memo: null,
          updatedAt: time,
        },
      },
    }),
  );
}
export function MemoDocs() {
  return applyDecorators(
    path(),
    ApiBody({
      schema: {
        ...object({
          memo: {
            ...nullableText,
            description: 'null로 삭제합니다. UTF-8 기준 최대 65,535바이트.',
          },
        }),
        example: { memo: '회신 예정' },
      },
    }),
    ApiOkResponse({
      description: '저장한 상담 메모',
      schema: {
        ...object({ id, memo: nullableText, updatedAt: date }),
        example: { id: '41', memo: '회신 예정', updatedAt: time },
      },
    }),
  );
}
export function ReadDocs() {
  return applyDecorators(
    path(),
    ApiResponse({
      status: 204,
      description: '최초 읽음 시각과 실무자를 보존합니다. 본문이 없습니다.',
    }),
  );
}
export function TransitionDocs() {
  return applyDecorators(
    path(),
    ApiBody({
      schema: {
        ...object({ status: { ...text, enum: [...targets] } }),
        example: { status: 'IN_PROGRESS' },
      },
    }),
    ApiOkResponse({
      description:
        '저장한 문의 상태. 같은 목표 상태를 재요청하면 현재 값을 반환합니다.',
      schema: {
        ...object({ id, status, updatedAt: date }),
        example: { id: '41', status: 'IN_PROGRESS', updatedAt: time },
      },
    }),
  );
}
const errors = {
  401: ['UNAUTHENTICATED', '로그인이 필요합니다.'],
  403: ['FORBIDDEN', '기관 실무자 권한이 필요합니다.'],
  404: ['NOT_FOUND', '문의를 찾을 수 없습니다.'],
  409: ['INVALID_TRANSITION', '현재 문의 상태에서 허용되지 않는 전이입니다.'],
  422: ['VALIDATION_ERROR', '입력한 값을 확인해 주세요.'],
} as const;
export function InquiryErrors(...codes: (keyof typeof errors)[]) {
  return applyDecorators(
    ...codes.map((http) => {
      const [code, message] = errors[http];
      const details =
        http === 422
          ? object({
              fieldErrors: {
                type: 'array',
                items: object({ field: text, reason: text }),
              },
            })
          : { type: 'object' as const };
      return ApiResponse({
        status: http,
        description: message,
        schema: {
          ...object({
            code: { ...text, enum: [code] },
            message: text,
            details,
            requestId: text,
          }),
          example: {
            code,
            message,
            details:
              http === 422
                ? {
                    fieldErrors: [
                      {
                        field: 'status',
                        reason: '허용된 값과 필수 조건을 확인해 주세요.',
                      },
                    ],
                  }
                : {},
            requestId: 'req_example',
          },
        },
      });
    }),
  );
}
