import { AuthError } from '../auth/auth-error.js';
import { MATCHING_OPERATIONS } from '../db/enums.js';

export function invalid(field: string, reason = '입력한 값을 확인해 주세요.'): never {
  throw new AuthError(422, 'VALIDATION_ERROR', '입력한 값을 확인해 주세요.', {
    fieldErrors: [{ field, reason }],
  });
}

export function id(value: unknown, field: string): number {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) invalid(field);
  return Number(value);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function ids(value: unknown, field: string): number[] {
  if (!Array.isArray(value) || value.length === 0) invalid(field);
  const result = value.map((item, index) => {
    if (typeof item === 'number' && Number.isSafeInteger(item) && item > 0) return item;
    return id(item, `${field}[${index}]`);
  });
  if (new Set(result).size !== result.length) invalid(field, '중복 ID를 입력할 수 없습니다.');
  return result;
}

export function createRun(body: unknown) {
  if (!record(body)) invalid('body');
  const operation = body.operation;
  if (!MATCHING_OPERATIONS.includes(operation as (typeof MATCHING_OPERATIONS)[number])) invalid('operation');
  return {
    recruitmentId: id(body.recruitmentId, 'recruitmentId'),
    seniorIds: ids(body.seniorIds, 'seniorIds'),
    jobIds: ids(body.jobIds, 'jobIds'),
    operation: operation as (typeof MATCHING_OPERATIONS)[number],
    parentRunId: body.parentRunId === null || body.parentRunId === undefined ? null : id(body.parentRunId, 'parentRunId'),
  };
}

export function targetsQuery(query: Record<string, unknown>) {
  const raw = query.recruitmentId;
  if (raw === undefined || raw === null || raw === '')
    return { recruitmentId: undefined };
  return { recruitmentId: id(raw, 'recruitmentId') };
}

export function patchCandidate(body: unknown) {
  if (!record(body) || typeof body.isExcluded !== 'boolean') invalid('isExcluded');
  const reason = body.exclusionReason;
  const note = body.exclusionNote;
  if (body.isExcluded && typeof reason !== 'string') invalid('exclusionReason');
  if (!body.isExcluded && (reason !== undefined && reason !== null || note !== undefined && note !== null)) invalid('exclusionReason');
  if (reason === 'OTHER' && (typeof note !== 'string' || note.trim() === '')) invalid('exclusionNote');
  if (reason !== undefined && reason !== null && !['WORK_CONTENT','COMMUTE','SCHEDULE','PERFORMANCE','NO_LONGER_WILLING','OTHER'].includes(reason as string)) invalid('exclusionReason');
  return { isExcluded: body.isExcluded, exclusionReason: body.isExcluded ? reason as any : null, exclusionNote: body.isExcluded && reason === 'OTHER' ? note as string : null };
}

export function offer(body: unknown) {
  if (!record(body) || typeof body.responseDeadline !== 'string') invalid('responseDeadline');
  const deadline = new Date(body.responseDeadline);
  if (Number.isNaN(deadline.getTime())) invalid('responseDeadline');
  if (body.proposalNote !== undefined && body.proposalNote !== null && typeof body.proposalNote !== 'string') invalid('proposalNote');
  return { responseDeadline: deadline, proposalNote: body.proposalNote as string | null | undefined };
}

export function listQuery(query: Record<string, unknown>) {
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) invalid('limit');
  return { q: typeof query.q === 'string' ? query.q : undefined, limit };
}
