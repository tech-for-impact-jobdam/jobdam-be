import { AuthError } from '../auth/auth-error.js';
import { digest } from '../auth/tokens.js';
import {
  ASSIGNMENT_REJECT_REASONS,
  type AssignmentRejectReason,
} from '../db/enums.js';

export const missingOffer = () =>
  new AuthError(404, 'NOT_FOUND', '제안을 찾을 수 없습니다.');
export function offerId(value: string) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw missingOffer();
  return Number(value);
}
function invalid(field: string): never {
  throw new AuthError(422, 'VALIDATION_ERROR', '입력한 값을 확인해 주세요.', {
    fieldErrors: [{ field, reason: '허용된 값과 필수 조건을 확인해 주세요.' }],
  });
}
export function responseInput(key: string | undefined, body: unknown) {
  if (!key?.trim()) invalid('Idempotency-Key');
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    invalid('decision');
  const data = body as Record<string, unknown>;
  const { decision } = data;
  if (decision !== 'ACCEPT' && decision !== 'REJECT') invalid('decision');
  const allowed = decision === 'ACCEPT' ? 'conditionsRead' : 'rejectReason';
  for (const field of Object.keys(data)) {
    if (field !== 'decision' && field !== allowed) invalid(field);
  }
  let reason: AssignmentRejectReason | null = null;
  let reasonNote: string | null = null;
  if (decision === 'ACCEPT') {
    if (data.conditionsRead !== true) invalid('conditionsRead');
  } else {
    if (typeof data.rejectReason !== 'string') invalid('rejectReason');
    const value = data.rejectReason.trim();
    if (!value || Array.from(value).length > 255) invalid('rejectReason');
    const code = ASSIGNMENT_REJECT_REASONS.find((entry) => entry === value);
    reason = code ?? 'OTHER';
    reasonNote = code ? null : value;
  }
  return {
    accepted: decision === 'ACCEPT',
    reason,
    reasonNote,
    keyHash: digest(key),
    bodyHash: digest(JSON.stringify([decision, data[allowed]])),
  };
}
