import { HttpException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

export class AuthError extends HttpException {
  constructor(
    status: number,
    code: string,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super({ code, message, details, requestId: randomUUID() }, status);
  }
}

export function invalid(
  field: string,
  reason = '허용된 값과 필수 조건을 확인해 주세요.',
): never {
  throw new AuthError(422, 'VALIDATION_FAILED', '입력한 값을 확인해 주세요.', {
    fieldErrors: [{ field, reason }],
  });
}

export const invalidOtp = () =>
  new AuthError(410, 'OTP_INVALIDATED', '인증번호를 다시 받아 주세요.');
export const invalidSignup = () =>
  new AuthError(
    410,
    'SIGNUP_VERIFICATION_INVALIDATED',
    '휴대전화 번호를 다시 인증해 주세요.',
  );
export const roleConflict = () =>
  new AuthError(409, 'ROLE_CONFLICT', '해당 역할로 진행할 수 없습니다.');
export const existingAccount = () =>
  new AuthError(409, 'ACCOUNT_ALREADY_EXISTS', '이미 가입한 번호입니다.');
export class UnauthenticatedError extends AuthError {
  constructor() {
    super(401, 'UNAUTHENTICATED', '로그인이 필요합니다.');
  }
}
export const unauthenticated = () => new UnauthenticatedError();
export const smsUnavailable = () =>
  new AuthError(
    503,
    'SMS_DELIVERY_UNAVAILABLE',
    '인증 문자를 발송하지 못했습니다.',
  );
