import type { SchemaObject } from '@nestjs/swagger';
import { AuthError } from '../auth/auth-error.js';
import { PARTICIPATION_TYPES, type RequirementLevel } from '../db/enums.js';
import type { job } from '../db/schema.js';
import { createSchema, patchSchema } from './org-jobs.contract.js';

export function invalid(
  field: string,
  reason = '허용된 값과 필수 조건을 확인해 주세요.',
): never {
  throw new AuthError(422, 'VALIDATION_ERROR', '입력한 값을 확인해 주세요.', {
    fieldErrors: [{ field, reason }],
  });
}
export function numericId(value: unknown, field: string): number {
  if (
    typeof value !== 'string' ||
    !/^[1-9]\d*$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  )
    invalid(field);
  return Number(value);
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
// The same field definitions describe the HTTP body in Swagger and validate it here.
export function validate(
  schema: SchemaObject,
  value: unknown,
  field: string,
): void {
  if (value === null && schema.nullable) return;
  switch (schema.type) {
    case 'object': {
      if (!record(value)) invalid(field || 'body');
      const properties = schema.properties ?? {};
      for (const key of schema.required ?? [])
        if (!Object.hasOwn(value, key))
          invalid(field ? field + '.' + key : key);
      for (const [key, child] of Object.entries(value)) {
        const path = field ? field + '.' + key : key;
        if (!Object.hasOwn(properties, key)) invalid(path);
        validate(properties[key] as SchemaObject, child, path);
      }
      break;
    }
    case 'array':
      if (
        !Array.isArray(value) ||
        value.length < (schema.minItems ?? 0) ||
        value.length > (schema.maxItems ?? Infinity)
      )
        invalid(field);
      value.forEach((item, index) =>
        validate(schema.items as SchemaObject, item, field + '[' + index + ']'),
      );
      break;
    case 'integer':
      if (
        typeof value !== 'number' ||
        !Number.isSafeInteger(value) ||
        value < (schema.minimum ?? -Infinity) ||
        value > (schema.maximum ?? Infinity)
      )
        invalid(field);
      break;
    case 'string':
      if (
        typeof value !== 'string' ||
        Array.from(value).length < (schema.minLength ?? 0) ||
        (schema.maxLength !== undefined &&
          Array.from(value).length > schema.maxLength) ||
        (schema.pattern && !new RegExp(schema.pattern).test(value)) ||
        (schema.enum && !schema.enum.includes(value))
      )
        invalid(field);
      break;
    case 'boolean':
      if (typeof value !== 'boolean') invalid(field);
      break;
    default:
      throw new Error('Unsupported job input schema');
  }
}
type Insert = typeof job.$inferInsert;
type Fields = Omit<Insert, 'id' | 'createdAt' | 'updatedAt' | 'organizationId'>;
export type Requirement = {
  profileItemId: number;
  requirementLevel: RequirementLevel;
  requiredLevel: number;
};
export type JobPatch = Partial<Fields> & { requirements?: Requirement[] };
export type JobCreate = JobPatch &
  Required<
    Pick<Fields, 'title' | 'programType' | 'workDays' | 'capacity' | 'regionId'>
  > & { jobType: NonNullable<Fields['jobType']> };

export function readBody(body: unknown, mode: 'create'): JobCreate;
export function readBody(body: unknown, mode: 'patch'): JobPatch;
export function readBody(body: unknown, mode: 'create' | 'patch'): JobPatch {
  validate(mode === 'create' ? createSchema : patchSchema, body, '');
  const raw = body as Record<string, unknown>;
  const result = { ...raw } as JobPatch;
  if (raw.regionId !== undefined)
    result.regionId = numericId(raw.regionId, 'regionId');
  if (result.requirements) {
    const seen = new Set<number>();
    result.requirements = result.requirements.map((item, index) => {
      const field = 'requirements[' + index + '].profileItemId';
      const id = numericId(item.profileItemId, field);
      if (seen.has(id)) invalid(field, '같은 조건을 두 번 지정할 수 없습니다.');
      seen.add(id);
      return { ...item, profileItemId: id };
    });
  }
  if (
    result.description &&
    Buffer.byteLength(result.description, 'utf8') > 65535
  )
    invalid('description');
  return result;
}
export function encodeCursor(id: number) {
  return Buffer.from(String(id)).toString('base64url');
}
export function listFilters(query: Record<string, unknown>) {
  const { q, jobType, hasVacancy, cursor, limit = '10' } = query;
  if (q !== undefined && typeof q !== 'string') invalid('q');
  const type = PARTICIPATION_TYPES.find((value) => value === jobType);
  if (jobType !== undefined && !type) invalid('jobType');
  if (
    hasVacancy !== undefined &&
    hasVacancy !== 'true' &&
    hasVacancy !== 'false'
  )
    invalid('hasVacancy');
  if (typeof limit !== 'string' || !/^(?:[1-9]\d?|100)$/.test(limit))
    invalid('limit');
  let before: number | undefined;
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || cursor.length > 24) invalid('cursor');
    before = numericId(
      Buffer.from(cursor, 'base64url').toString('utf8'),
      'cursor',
    );
    if (encodeCursor(before) !== cursor) invalid('cursor');
  }
  return {
    q,
    jobType: type,
    hasVacancy: hasVacancy === undefined ? undefined : hasVacancy === 'true',
    before,
    limit: Number(limit),
  };
}
