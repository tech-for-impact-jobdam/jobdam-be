import { applyDecorators } from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiResponse,
  type SchemaObject,
} from '@nestjs/swagger';
import type { MemberRole } from '../db/enums.js';

const phone: SchemaObject = {
  type: 'string',
  pattern: '^\\d{3}-?\\d{4}-?\\d{4}$',
  description:
    '실제 SMS는 010 휴대전화 번호를 사용합니다. 예약된 000 번호는 로컬 BE 또는 개발자 키가 있는 공용 dev 요청에서만 허용합니다.',
};
const verificationId: SchemaObject = {
  type: 'string',
  pattern: '^[1-9][0-9]*$',
  example: '42',
};
const tokenSchema: SchemaObject = {
  type: 'string',
  pattern: '^[A-Za-z0-9_-]{43}$',
  example: 'A'.repeat(43),
};

export const sessionResponse: SchemaObject = {
  type: 'object',
  additionalProperties: false,
  required: ['sessionId'],
  properties: { sessionId: tokenSchema },
  example: { sessionId: tokenSchema.example },
};

export const challengeBody = ApiBody({
  required: true,
  schema: {
    oneOf: [
      {
        type: 'object',
        required: ['role', 'phone'],
        not: { required: ['authType'] },
        properties: { role: { type: 'string', enum: ['SENIOR'] }, phone },
      },
      {
        type: 'object',
        required: ['role', 'phone', 'authType'],
        properties: {
          role: { type: 'string', enum: ['ORG_STAFF', 'BUSINESS'] },
          phone,
          authType: { type: 'string', enum: ['LOGIN', 'SIGNUP'] },
        },
      },
    ],
  },
  examples: {
    senior: {
      summary: '시니어 로그인',
      value: { role: 'SENIOR', phone: '000-0000-1001' },
    },
    organization: {
      summary: '기관 로그인',
      value: { role: 'ORG_STAFF', phone: '000-0000-2001', authType: 'LOGIN' },
    },
    business: {
      summary: '수요처 로그인',
      value: { role: 'BUSINESS', phone: '000-0000-3001', authType: 'LOGIN' },
    },
    signup: {
      summary: '기관 가입 미리보기',
      value: { role: 'ORG_STAFF', phone: '000-0000-2101', authType: 'SIGNUP' },
    },
  },
});

export const challengeResponse: SchemaObject = {
  type: 'object',
  required: ['phoneVerificationId', 'expiresAt', 'resendAvailableAt'],
  properties: {
    phoneVerificationId: verificationId,
    expiresAt: { type: 'string', format: 'date-time' },
    resendAvailableAt: { type: 'string', format: 'date-time' },
  },
  example: {
    phoneVerificationId: '42',
    expiresAt: '2026-01-01T00:03:00.000Z',
    resendAvailableAt: '2026-01-01T00:01:00.000Z',
  },
};

export const verificationBody = ApiBody({
  required: true,
  schema: {
    type: 'object',
    required: ['phoneVerificationId', 'code'],
    properties: {
      phoneVerificationId: verificationId,
      code: {
        type: 'string',
        pattern: '^[0-9]{6}$',
        description: '문자 또는 개발용 테스트 코드. 앞자리 0을 유지하세요.',
      },
    },
    example: { phoneVerificationId: '42', code: '020718' },
  },
});

export const verificationResponse: SchemaObject = {
  oneOf: [
    { ...sessionResponse, title: '시니어 로그인' },
    {
      title: '기관·수요처 로그인',
      type: 'object',
      additionalProperties: false,
      required: ['result', 'sessionId'],
      properties: {
        result: { type: 'string', enum: ['SIGNED_IN'] },
        sessionId: tokenSchema,
      },
      example: { result: 'SIGNED_IN', sessionId: tokenSchema.example },
    },
    {
      title: '가입 필요',
      type: 'object',
      additionalProperties: false,
      required: ['result', 'signupToken'],
      properties: {
        result: { type: 'string', enum: ['REGISTRATION_REQUIRED'] },
        signupToken: tokenSchema,
      },
      example: { result: 'REGISTRATION_REQUIRED', signupToken: 'B'.repeat(43) },
    },
  ],
};

export function authErrorResponse(
  status: number,
  description: string,
  ...codes: string[]
) {
  return ApiResponse({
    status,
    description,
    schema: {
      type: 'object',
      required: ['code', 'message', 'details', 'requestId'],
      properties: {
        code: { type: 'string', enum: codes },
        message: { type: 'string' },
        details: {
          type: 'object',
          additionalProperties: true,
          description:
            '입력 오류는 fieldErrors 배열, 재발송 대기 중에는 resendAvailableAt을 포함합니다.',
        },
        requestId: { type: 'string', format: 'uuid' },
      },
    },
  });
}

export const invalidJson = authErrorResponse(
  400,
  '요청 본문의 JSON 형식 오류',
  'INVALID_JSON',
);
export const invalidFields = authErrorResponse(
  422,
  '필수 값 또는 입력 형식 오류',
  'VALIDATION_FAILED',
);

export function registrationDocs(role: MemberRole) {
  const senior = role === 'SENIOR';
  const nameField = senior ? 'name' : 'contactName';
  const affiliation = role === 'ORG_STAFF' ? 'organizationName' : 'companyName';
  const requiredConsent: SchemaObject = { type: 'boolean', enum: [true] };
  const properties: Record<string, SchemaObject> = {
    [nameField]: {
      type: 'string',
      minLength: 1,
      maxLength: 50,
      example: '테스트 담당자',
    },
    consents: {
      type: 'object',
      additionalProperties: false,
      required: ['terms', 'privacy'],
      properties: {
        terms: requiredConsent,
        privacy: requiredConsent,
        ...(!senior && { marketing: { type: 'boolean', default: false } }),
      },
    },
  };
  const required = [nameField, 'consents'];
  if (!senior) {
    required.push(affiliation);
    properties[affiliation] = {
      type: 'string',
      minLength: 1,
      maxLength: 100,
      example: '테스트 기관',
    };
    properties.email = {
      type: 'string',
      format: 'email',
      nullable: true,
      maxLength: 100,
    };
  }
  return applyDecorators(
    ApiCookieAuth('signupCookie'),
    ApiHeader({
      name: 'Idempotency-Key',
      required: true,
      schema: { type: 'string', minLength: 1, maxLength: 255 },
      description:
        '가입 시도마다 새 키를 만들고 동일 요청 재시도에는 같은 키와 본문을 사용하세요.',
    }),
    ApiBody({
      required: true,
      schema: {
        type: 'object',
        additionalProperties: false,
        required,
        properties,
        example: {
          [nameField]: '테스트 사용자',
          ...(!senior && { [affiliation]: '테스트 기관' }),
          consents: { terms: true, privacy: true },
        },
      },
    }),
    ApiCreatedResponse({
      description:
        '가입 완료. 본문에 sessionId를 반환합니다. 로컬 또는 유효한 개발자 키로 호출한 공용 dev에서는 가입 쿠키를 지우고 로그인 쿠키도 설정합니다.',
      schema: sessionResponse,
    }),
    invalidJson,
    invalidFields,
    authErrorResponse(
      409,
      '역할·계정·재시도 본문 충돌. 가입 미리보기 번호는 DEV_SIGNUP_PREVIEW를 반환하며 계정이 생성되지 않습니다.',
      'ROLE_CONFLICT',
      'ACCOUNT_ALREADY_EXISTS',
      'IDEMPOTENCY_KEY_CONFLICT',
      'DEV_SIGNUP_PREVIEW',
    ),
    authErrorResponse(
      410,
      '가입 증명 누락·만료·무효 또는 사용 후 다른 키로 재시도',
      'SIGNUP_VERIFICATION_INVALIDATED',
    ),
    authErrorResponse(
      503,
      '인증 서비스 설정을 확인하세요.',
      'AUTH_UNAVAILABLE',
    ),
  );
}
