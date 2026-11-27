import { applyDecorators } from '@nestjs/common';
import { ApiResponse, type SchemaObject } from '@nestjs/swagger';

const idExample = 'p_1f7b3b3a2022419a819da863fc843909';
const string: SchemaObject = { type: 'string' };
const boolean: SchemaObject = { type: 'boolean' };
const strings: SchemaObject = { type: 'array', items: string };
const nullable: SchemaObject = { type: 'string', nullable: true };
function object(
  properties: Record<string, SchemaObject>,
  example?: unknown,
): SchemaObject {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
    ...(example ? { example } : {}),
  };
}
const exampleTalent = {
  publicId: idExample,
  careerSummary: '복지관 안내',
  skills: ['방문객 응대'],
  wishes: {
    tasks: ['안내'],
    regions: ['대전광역시 중구'],
    timeSlots: ['오전'],
  },
};
export const accountSchema = object(
  {
    name: string,
    phone: string,
    companyName: string,
    email: nullable,
    consents: object({ terms: boolean, privacy: boolean, marketing: boolean }),
  },
  {
    name: '예시 담당자',
    phone: '01000000000',
    companyName: '예시기업',
    email: null,
    consents: { terms: true, privacy: true, marketing: false },
  },
);
export const talentSchema = object(
  {
    publicId: string,
    careerSummary: string,
    skills: strings,
    wishes: object({ tasks: strings, regions: strings, timeSlots: strings }),
  },
  exampleTalent,
);
export const listSchema = object(
  { items: { type: 'array', items: talentSchema }, nextCursor: nullable },
  { items: [exampleTalent], nextCursor: null },
);
export const inquirySchema: SchemaObject = {
  ...object({
    publicId: { ...nullable, description: '생략 또는 null이면 일반 문의' },
    supportRequested: {
      ...boolean,
      description: '지정 문의 기본 false, 일반 문의는 항상 true',
    },
    content: { ...string, minLength: 1 },
    contactConsent: { type: 'boolean', enum: [true] },
  }),
  required: ['content', 'contactConsent'],
  example: {
    publicId: idExample,
    content: '오전 안내 업무를 문의합니다.',
    contactConsent: true,
  },
};
export const receiptSchema = object(
  {
    id: string,
    inquiryType: { type: 'string', enum: ['TARGETED', 'GENERAL'] },
    publicId: nullable,
    status: { type: 'string', enum: ['RECEIVED'] },
    createdAt: { type: 'string', format: 'date-time' },
  },
  {
    id: '41',
    inquiryType: 'TARGETED',
    publicId: idExample,
    status: 'RECEIVED',
    createdAt: '2026-11-24T02:00:00.000Z',
  },
);
const errors = {
  401: ['UNAUTHENTICATED', '로그인이 필요합니다.'],
  403: ['FORBIDDEN', '수요처 계정의 권한을 확인해 주세요.'],
  404: ['TALENT_NOT_AVAILABLE', '조회할 수 있는 공개 인재가 없습니다.'],
  409: [
    'IDEMPOTENCY_KEY_CONFLICT',
    '같은 요청 키로 다른 본문이 접수되었습니다.',
  ],
  422: ['VALIDATION_ERROR', '입력값을 확인해 주세요.'],
} as const;
export function BusinessErrors(...statuses: (keyof typeof errors)[]) {
  return applyDecorators(
    ...statuses.map((status) => {
      const [code, message] = errors[status];
      const examples: Record<string, { value: object }> = {
        [code]: {
          value: {
            code,
            message,
            details:
              status === 422
                ? {
                    fieldErrors: [
                      {
                        field: 'content',
                        reason: '허용된 값과 필수 조건을 확인해 주세요.',
                      },
                    ],
                  }
                : {},
            requestId: 'req_example',
          },
        },
      };
      if (status === 409)
        examples.NO_RECEIVING_ORG = {
          value: {
            code: 'NO_RECEIVING_ORG',
            message: '이 인재의 문의를 받을 소속 기관이 없습니다.',
            details: {},
            requestId: 'req_example',
          },
        };
      return ApiResponse({
        status,
        description:
          status === 409 ? '요청 키 충돌 또는 수신 기관 없음' : message,
        content: {
          'application/json': {
            schema: object({
              code: string,
              message: string,
              details: { type: 'object', additionalProperties: true },
              requestId: string,
            }),
            examples,
          },
        },
      });
    }),
  );
}
