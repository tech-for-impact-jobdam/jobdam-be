import { AuthError } from '../auth/auth-error.js';
import { invalid, listFilters } from '../org-jobs/org-jobs.input.js';

export const jobNotFound = () =>
  new AuthError(404, 'NOT_FOUND', '일자리를 찾을 수 없습니다.');

export function jobIdParam(id: string) {
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))
    throw jobNotFound();
  return Number(id);
}

export function seniorFilters(query: Record<string, unknown>) {
  for (const key of Object.keys(query)) {
    if (!['interestOnly', 'limit', 'cursor'].includes(key)) invalid(key);
  }
  const { interestOnly = 'false', limit = '20', cursor } = query;
  if (interestOnly !== 'true' && interestOnly !== 'false')
    invalid('interestOnly');
  const page = listFilters({ limit, cursor });
  return {
    interestOnly: interestOnly === 'true',
    limit: page.limit,
    before: page.before,
  };
}
