import {
  APPLICATION_STATUSES,
  ASSIGNMENT_STATUSES,
  ELIGIBILITY_STATUSES,
  PARTICIPATION_TYPES,
} from '../db/enums.js';
import {
  encodeCursor,
  invalid,
  numericId,
} from '../org-jobs/org-jobs.input.js';
export const sections = [
  'WORK_PROFILE',
  'CONDITIONS',
  'ADMIN',
  'EVIDENCE',
] as const;
export const states = ['COMPLETE', 'INCOMPLETE'] as const;
export function choice<T extends string>(
  value: unknown,
  values: readonly T[],
  key: string,
) {
  return values.find((item) => item === value) ?? invalid(key);
}
export function filters(query: Record<string, unknown>) {
  const { q, limit = '10', cursor } = query;
  if (q !== undefined && typeof q !== 'string') invalid('q');
  const size = numericId(limit, 'limit');
  if (size > 100) invalid('limit');
  let before: number | undefined;
  if (cursor !== undefined) {
    if (typeof cursor !== 'string') invalid('cursor');
    before = numericId(Buffer.from(cursor, 'base64url').toString(), 'cursor');
    if (encodeCursor(before) !== cursor) invalid('cursor');
  }
  const optional = <T extends string>(key: string, allowed: readonly T[]) =>
    query[key] === undefined ? undefined : choice(query[key], allowed, key);
  return {
    q,
    before,
    limit: size,
    applicationStatus: optional('applicationStatus', APPLICATION_STATUSES),
    profileState: optional('profileState', states),
    assignmentStatus: optional('assignmentStatus', ASSIGNMENT_STATUSES),
    participationType: optional('participationType', PARTICIPATION_TYPES),
  };
}
export function selection(body: unknown) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    !Object.keys(body).length
  )
    invalid('body');
  for (const key of Object.keys(body))
    if (!['applicationStatus', 'eligibilityStatus'].includes(key)) invalid(key);
  const v = body as Record<string, unknown>;
  return {
    applicationStatus:
      v.applicationStatus === undefined
        ? undefined
        : choice(
            v.applicationStatus,
            APPLICATION_STATUSES,
            'applicationStatus',
          ),
    eligibilityStatus:
      v.eligibilityStatus === undefined
        ? undefined
        : choice(
            v.eligibilityStatus,
            ELIGIBILITY_STATUSES,
            'eligibilityStatus',
          ),
  };
}
