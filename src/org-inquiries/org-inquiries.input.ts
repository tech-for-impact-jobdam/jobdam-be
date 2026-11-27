import { AuthError } from '../auth/auth-error.js';
import {
  BUSINESS_INQUIRY_STATUSES,
  type BusinessInquiryStatus,
} from '../db/enums.js';

export const targets = ['IN_PROGRESS', 'COMPLETED', 'CLOSED'] as const;
export type Target = (typeof targets)[number];
export const filters = [...BUSINESS_INQUIRY_STATUSES, 'DONE'] as const;
type Filter = BusinessInquiryStatus | 'DONE';
export const notFound = () =>
  new AuthError(404, 'NOT_FOUND', '문의를 찾을 수 없습니다.');
function invalid(field: string): never {
  throw new AuthError(422, 'VALIDATION_ERROR', '입력한 값을 확인해 주세요.', {
    fieldErrors: [{ field, reason: '허용된 값과 필수 조건을 확인해 주세요.' }],
  });
}
function positiveId(value: string) {
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
}
export function inquiryId(value: string) {
  if (!positiveId(value)) throw notFound();
  return Number(value);
}
function fieldValue(body: unknown, field: string): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid(field);
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== field) invalid(field);
  return (body as Record<string, unknown>)[field];
}
export function memoInput(body: unknown) {
  const memo = fieldValue(body, 'memo');
  if (
    memo !== null &&
    (typeof memo !== 'string' || Buffer.byteLength(memo) > 65535)
  )
    invalid('memo');
  return memo;
}
export function targetInput(body: unknown): Target {
  const value = fieldValue(body, 'status');
  const target = targets.find((status) => status === value);
  if (!target) invalid('status');
  return target;
}
export function encodeCursor(
  org: number,
  status: Filter | undefined,
  createdAt: Date,
  id: number,
) {
  return Buffer.from(
    [org, status ?? 'ALL', createdAt.toISOString(), id].join('|'),
  ).toString('base64url');
}
export function listInput(query: Record<string, unknown>, org: number) {
  for (const key of Object.keys(query))
    if (!['limit', 'cursor', 'status'].includes(key)) invalid(key);
  const rawLimit = query.limit ?? '10';
  if (typeof rawLimit !== 'string' || !/^(?:[1-9]\d?|100)$/.test(rawLimit))
    invalid('limit');
  const status = filters.find((value) => value === query.status);
  if (query.status !== undefined && !status) invalid('status');
  let after: { createdAt: Date; id: number } | undefined;
  if (query.cursor !== undefined) {
    const cursor = query.cursor;
    if (typeof cursor !== 'string' || cursor.length > 160) invalid('cursor');
    const parts = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    const createdAt = new Date(parts[2]);
    if (
      parts.length !== 4 ||
      !positiveId(parts[3]) ||
      !Number.isFinite(createdAt.getTime()) ||
      createdAt.getUTCFullYear() < 1000 ||
      createdAt.getUTCFullYear() > 9999 ||
      encodeCursor(org, status, createdAt, Number(parts[3])) !== cursor
    )
      invalid('cursor');
    after = { createdAt, id: Number(parts[3]) };
  }
  return { limit: Number(rawLimit), status, after };
}
