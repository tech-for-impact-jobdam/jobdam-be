import { createHash, timingSafeEqual } from 'node:crypto';
import { readSecretEnv } from '../db/database.config.js';
import type { MemberRole } from '../db/enums.js';
import { invalid } from './auth-error.js';

const roleDigit = { SENIOR: '1', ORG_STAFF: '2', BUSINESS: '3' } as const;

export function shouldSeedTestAccounts() {
  const stage = process.env.JOBDAM_DEPLOY_ENV;
  return stage === 'dev' || stage === 'local';
}

export function isDeveloperRequest(apiKey?: string) {
  const stage = process.env.JOBDAM_DEPLOY_ENV;
  if (stage === 'local') return true;
  if (stage !== 'dev' || !apiKey || !/^[a-f0-9]{64}$/.test(apiKey))
    return false;
  let expected: string | undefined;
  try {
    expected = readSecretEnv('DEV_API_KEY_SHA256');
  } catch {
    return false;
  }
  if (!expected || !/^[a-f0-9]{64}$/.test(expected)) return false;
  return timingSafeEqual(
    createHash('sha256').update(apiKey).digest(),
    Buffer.from(expected, 'hex'),
  );
}

export function devLoginPhone(role: MemberRole, slot: number) {
  return `0000000${roleDigit[role]}00${slot}`;
}

// Validate both incoming numbers and stored challenges/proofs, so changing
// environments cannot turn an outstanding test proof into a real account.
export function phoneMode(phone: string, role: MemberRole, apiKey?: string) {
  if (/^010\d{8}$/.test(phone)) return 'sms';
  const match = /^0000000([123])([01])0\d$/.exec(phone);
  if (!match || match[1] !== roleDigit[role] || !isDeveloperRequest(apiKey)) {
    invalid(
      'phone',
      '이 요청에서 사용할 수 있는 휴대전화 번호를 입력해 주세요.',
    );
  }
  return match[2] === '0' ? 'login' : 'preview';
}
