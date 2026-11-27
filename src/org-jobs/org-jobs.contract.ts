import type { SchemaObject } from '@nestjs/swagger';
import {
  JOB_STATUSES,
  JOB_TIME_SLOTS,
  PARTICIPATION_TYPES,
  PAY_TYPES,
  PROGRAM_TYPES,
  REQUIREMENT_LEVELS,
} from '../db/enums.js';

export const days = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const text = (maxLength?: number): SchemaObject => ({
  type: 'string',
  ...(maxLength ? { maxLength } : {}),
});
const enumeration = (values: readonly string[]): SchemaObject => ({
  type: 'string',
  enum: [...values],
});
const nullable = (schema: SchemaObject): SchemaObject => ({
  ...schema,
  nullable: true,
  ...(schema.enum ? { enum: [...schema.enum, null] } : {}),
});
const integer = (maximum?: number): SchemaObject => ({
  type: 'integer',
  minimum: 0,
  maximum,
});
export const idSchema: SchemaObject = {
  type: 'string',
  pattern: '^[1-9][0-9]*$',
};
const clock = nullable({
  type: 'string',
  pattern: '^(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$',
});
export const objectSchema = (
  properties: Record<string, SchemaObject>,
  required = Object.keys(properties),
): SchemaObject => ({
  type: 'object',
  additionalProperties: false,
  properties,
  ...(required.length ? { required } : {}),
});
export const requirementSchema = objectSchema({
  profileItemId: idSchema,
  requirementLevel: enumeration(REQUIREMENT_LEVELS),
  requiredLevel: {
    ...integer(127),
    description:
      'YES_NO·MULTI_CHOICE는 0 또는 1, SCALE_3는 0~2, SINGLE_CHOICE는 해당 항목에 등록된 보기의 level입니다.',
  },
});
const jobFields = {
  title: { ...text(100), minLength: 1, pattern: '\\S' },
  jobCategory: nullable(text(50)),
  jobType: enumeration(PARTICIPATION_TYPES),
  programType: enumeration(PROGRAM_TYPES),
  description: nullable({ ...text(), description: '수행 업무' }),
  regionId: idSchema,
  postalCode: nullable(text(10)),
  address: nullable(text(200)),
  addressDetail: nullable(text(100)),
  workDays: { type: 'array', items: enumeration(days) },
  timeSlot: nullable(enumeration(JOB_TIME_SLOTS)),
  workStartTime: clock,
  workEndTime: clock,
  monthlyHours: nullable(integer(2147483647)),
  scheduleNote: nullable(text(255)),
  payAmount: nullable(integer(9999999999)),
  payType: enumeration(PAY_TYPES),
  payNote: nullable(text(100)),
  supportNote: nullable(text(500)),
  qualificationNote: nullable(text(500)),
  capacity: integer(2147483647),
  occupiedCount: integer(2147483647),
  status: enumeration(['OPEN', 'CLOSED']),
  requirements: { type: 'array', items: requirementSchema },
} satisfies Record<string, SchemaObject>;
export const createSchema = objectSchema(jobFields, [
  'title',
  'jobType',
  'programType',
  'regionId',
  'workDays',
  'capacity',
]);
export const patchSchema = {
  ...objectSchema(jobFields, []),
  description:
    '생략한 필드는 유지합니다. nullable 필드에 null을 보내면 비웁니다. requirements는 전체를 교체하며 빈 배열은 전체 해제입니다.',
};
const counts = {
  pending: integer(),
  confirmed: integer(),
  remaining: { type: 'integer' },
} satisfies Record<string, SchemaObject>;
const display = {
  id: idSchema,
  title: jobFields.title,
  jobCategory: jobFields.jobCategory,
  jobType: nullable(jobFields.jobType),
  programType: jobFields.programType,
  regionId: idSchema,
  workDays: jobFields.workDays,
  timeSlot: jobFields.timeSlot,
  status: enumeration(JOB_STATUSES),
  capacity: jobFields.capacity,
  occupiedCount: jobFields.occupiedCount,
  ...counts,
};
export const listSchema = objectSchema({
  items: { type: 'array', items: objectSchema(display) },
  nextCursor: nullable(text()),
});
const timestamp: SchemaObject = { type: 'string', format: 'date-time' };
export const detailSchema = objectSchema({
  ...jobFields,
  ...display,
  organizationId: idSchema,
  createdAt: timestamp,
  updatedAt: timestamp,
});
export const savedSchema = objectSchema({
  id: idSchema,
  status: display.status,
  remaining: counts.remaining,
});
