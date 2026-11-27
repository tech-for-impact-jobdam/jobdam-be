import { AuthError } from '../auth/auth-error.js';
import { digest } from '../auth/tokens.js';

function invalid(field: string): never {
  throw new AuthError(422, 'VALIDATION_ERROR', '입력값을 확인해 주세요.', {
    fieldErrors: [{ field, reason: '허용된 값과 필수 조건을 확인해 주세요.' }],
  });
}
const publicIdPattern = /^p_[0-9a-f]{32}$/;
export function isPublicId(value: unknown): value is string {
  return typeof value === 'string' && publicIdPattern.test(value);
}
export function readSearch(query: Record<string, unknown>) {
  for (const key of Object.keys(query))
    if (!['q', 'limit', 'cursor'].includes(key)) invalid(key);
  if (query.q !== undefined && typeof query.q !== 'string') invalid('q');
  const q = (query.q ?? '').trim().toLowerCase();
  const raw = query.limit ?? '20';
  if (typeof raw !== 'string' || !/^(?:[1-9]\d?|100)$/.test(raw))
    invalid('limit');
  let after: string | undefined;
  if (query.cursor !== undefined) {
    if (typeof query.cursor !== 'string') invalid('cursor');
    const parts = query.cursor.split('.');
    if (parts.length !== 2 || !isPublicId(parts[0]) || parts[1] !== digest(q))
      invalid('cursor');
    after = parts[0];
  }
  return { q, limit: Number(raw), after };
}
export function readInquiry(body: unknown, key?: string) {
  if (!key?.trim()) invalid('Idempotency-Key');
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('body');
  const input = body as Record<string, unknown>;
  for (const field of Object.keys(input)) {
    if (
      !['content', 'contactConsent', 'publicId', 'supportRequested'].includes(
        field,
      )
    )
      invalid(field);
  }
  if (input.contactConsent !== true) invalid('contactConsent');
  if (
    typeof input.content !== 'string' ||
    !input.content.trim() ||
    Buffer.byteLength(input.content) > 65535
  )
    invalid('content');
  if (
    input.publicId != null &&
    (typeof input.publicId !== 'string' || !input.publicId.trim())
  )
    invalid('publicId');
  if (
    input.supportRequested !== undefined &&
    typeof input.supportRequested !== 'boolean'
  )
    invalid('supportRequested');
  const { publicId, content, supportRequested, contactConsent } = input;
  return {
    publicId: publicId ?? null,
    content: content.trim(),
    supportRequested: publicId ? (supportRequested ?? false) : true,
    requestKeyHash: digest(key),
    bodyHash: digest(
      JSON.stringify({ publicId, content, supportRequested, contactConsent }),
    ),
  };
}
