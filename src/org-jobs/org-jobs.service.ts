import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { AuthError } from '../auth/auth-error.js';
import type { AuthenticatedRequest } from '../auth/session-auth.guard.js';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import { CAPACITY_HOLDING_ASSIGNMENT_STATUSES } from '../db/enums.js';
import {
  job,
  jobAssignment,
  jobRequirementItem,
  orgStaff,
  profileItem,
  profileItemOption,
  region,
} from '../db/schema.js';
import {
  encodeCursor,
  invalid,
  type JobPatch,
  type JobCreate,
  type Requirement,
  type listFilters,
} from './org-jobs.input.js';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type User = AuthenticatedRequest['user'];
type Job = typeof job.$inferSelect;
const notFound = () =>
  new AuthError(404, 'NOT_FOUND', '일자리를 찾을 수 없습니다.');
const forbidden = () =>
  new AuthError(403, 'FORBIDDEN', '기관 담당자 권한이 필요합니다.');
const pending =
  sql<number>`count(case when ${jobAssignment.status} = 'PROPOSED' then 1 end)`.mapWith(
    Number,
  );
const confirmed =
  sql<number>`count(case when ${jobAssignment.status} = 'ACCEPTED' then 1 end)`.mapWith(
    Number,
  );
// The join only includes assignments that reserve a place.
const remaining =
  sql<number>`${job.capacity} - ${job.occupiedCount} - cast(count(${jobAssignment.id}) as signed)`.mapWith(
    Number,
  );
const holdingJoin = and(
  eq(jobAssignment.jobId, job.id),
  inArray(jobAssignment.status, CAPACITY_HOLDING_ASSIGNMENT_STATUSES),
);
const stats = { pending, confirmed, remaining };
const listFields = {
  id: job.id,
  title: job.title,
  jobType: job.jobType,
  jobCategory: job.jobCategory,
  programType: job.programType,
  regionId: job.regionId,
  workDays: job.workDays,
  timeSlot: job.timeSlot,
  status: job.status,
  capacity: job.capacity,
  occupiedCount: job.occupiedCount,
  ...stats,
};
const requirementFields = {
  profileItemId: jobRequirementItem.profileItemId,
  requirementLevel: jobRequirementItem.requirementLevel,
  requiredLevel: jobRequirementItem.requiredLevel,
};
function readRequirements(db: Tx, jobId: number) {
  return db
    .select(requirementFields)
    .from(jobRequirementItem)
    .where(eq(jobRequirementItem.jobId, jobId))
    .orderBy(asc(jobRequirementItem.profileItemId));
}
function serialize<T extends { id: number; regionId: number }>(row: T) {
  return { ...row, id: String(row.id), regionId: String(row.regionId) };
}
function conditionsChanged(
  current: Job,
  fields: Omit<JobPatch, 'requirements'>,
) {
  return (Object.keys(fields) as (keyof typeof fields)[]).some((key) => {
    if (['title', 'status', 'capacity', 'occupiedCount'].includes(key))
      return false;
    if (key === 'workDays')
      return (
        JSON.stringify([...current.workDays].sort()) !==
        JSON.stringify([...(fields.workDays ?? [])].sort())
      );
    return fields[key] !== current[key];
  });
}
function requirementsDiffer(before: Requirement[], after: Requirement[]) {
  const sorted = [...after].sort((a, b) => a.profileItemId - b.profileItemId);
  return (
    before.length !== sorted.length ||
    before.some(
      (row, i) =>
        row.profileItemId !== sorted[i].profileItemId ||
        row.requiredLevel !== sorted[i].requiredLevel ||
        row.requirementLevel !== sorted[i].requirementLevel,
    )
  );
}
async function checkReferences(tx: Tx, fields: JobPatch) {
  if (fields.regionId !== undefined) {
    const [row] = await tx
      .select({ id: region.id })
      .from(region)
      .where(eq(region.id, fields.regionId))
      .for('share');
    if (!row) invalid('regionId', '등록된 근무지역을 선택해 주세요.');
  }
  if (fields.requirements?.length) {
    const ids = fields.requirements.map((item) => item.profileItemId);
    const rows = await tx
      .select({
        id: profileItem.id,
        responseType: profileItem.responseType,
        optionLevel: profileItemOption.level,
      })
      .from(profileItem)
      .leftJoin(
        profileItemOption,
        eq(profileItemOption.profileItemId, profileItem.id),
      )
      .where(inArray(profileItem.id, ids))
      .for('share');
    const levelsByItem = new Map<number, Set<number>>();
    for (const { id, responseType, optionLevel } of rows) {
      if (responseType === 'SINGLE_CHOICE') {
        const levels = levelsByItem.get(id) ?? new Set<number>();
        if (optionLevel !== null) levels.add(optionLevel);
        levelsByItem.set(id, levels);
      } else {
        levelsByItem.set(
          id,
          new Set(responseType === 'SCALE_3' ? [0, 1, 2] : [0, 1]),
        );
      }
    }
    for (const [index, item] of fields.requirements.entries()) {
      const field = `requirements[${index}]`;
      const levels = levelsByItem.get(item.profileItemId);
      if (!levels)
        invalid(field + '.profileItemId', '등록된 조건을 선택해 주세요.');
      if (!levels.has(item.requiredLevel))
        invalid(
          field + '.requiredLevel',
          '해당 항목에 등록된 응답 단계를 선택해 주세요.',
        );
    }
  }
}
async function insertRequirements(tx: Tx, id: number, items: Requirement[]) {
  if (items.length)
    await tx
      .insert(jobRequirementItem)
      .values(items.map((item) => ({ ...item, jobId: id })));
}
@Injectable()
export class OrgJobsService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}
  async organization(user: User) {
    if (user.role !== 'ORG_STAFF') throw forbidden();
    const [staff] = await this.db
      .select({ organizationId: orgStaff.organizationId })
      .from(orgStaff)
      .where(eq(orgStaff.memberId, user.memberId));
    if (!staff) throw forbidden();
    return staff.organizationId;
  }
  async list(org: number, filters: ReturnType<typeof listFilters>) {
    const { q, jobType, hasVacancy, before, limit } = filters;
    const rows = await this.db
      .select(listFields)
      .from(job)
      .leftJoin(jobAssignment, holdingJoin)
      .where(
        and(
          eq(job.organizationId, org),
          jobType && eq(job.jobType, jobType),
          q
            ? or(
                sql`locate(${q}, ${job.title}) > 0`,
                sql`locate(${q}, ${job.description}) > 0`,
              )
            : undefined,
          before === undefined ? undefined : lt(job.id, before),
        ),
      )
      .groupBy(job.id)
      .having(
        hasVacancy === undefined
          ? undefined
          : hasVacancy
            ? sql`${remaining} > 0`
            : sql`${remaining} = 0`,
      )
      .orderBy(desc(job.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    return {
      items: page.map(serialize),
      nextCursor:
        rows.length > limit ? encodeCursor(page[page.length - 1].id) : null,
    };
  }
  detail(org: number, id: number) {
    return this.db.transaction(
      async (tx) => {
        const [row] = await tx
          .select({ ...getTableColumns(job), ...stats })
          .from(job)
          .leftJoin(jobAssignment, holdingJoin)
          .where(and(eq(job.id, id), eq(job.organizationId, org)))
          .groupBy(job.id);
        if (!row) throw notFound();
        const requirements = await readRequirements(tx, id);
        return {
          ...serialize(row),
          organizationId: String(org),
          requirements: requirements.map((item) => ({
            ...item,
            profileItemId: String(item.profileItemId),
          })),
        };
      },
      { isolationLevel: 'repeatable read' },
    );
  }
  create(org: number, input: JobCreate) {
    return this.db.transaction(async (tx) => {
      const { requirements = [], ...fields } = input;
      const remaining = fields.capacity - (fields.occupiedCount ?? 0);
      if (remaining < 0) invalid('occupiedCount');
      await checkReferences(tx, input);
      const [row] = await tx
        .insert(job)
        .values({ ...fields, organizationId: org })
        .$returningId();
      await insertRequirements(tx, row.id, requirements);
      return { id: String(row.id), status: fields.status ?? 'OPEN', remaining };
    });
  }
  patch(org: number, id: number, input: JobPatch) {
    return this.db.transaction(async (tx) => {
      // Assignment writers must lock the same parent before reserving or releasing seats.
      const [current] = await tx
        .select()
        .from(job)
        .where(and(eq(job.id, id), eq(job.organizationId, org)))
        .for('update');
      if (!current) throw notFound();
      const held = await tx
        .select({ id: jobAssignment.id })
        .from(jobAssignment)
        .where(
          and(
            eq(jobAssignment.jobId, id),
            inArray(jobAssignment.status, CAPACITY_HOLDING_ASSIGNMENT_STATUSES),
          ),
        )
        .for('update');
      const { requirements, ...fields } = input;
      const remaining =
        (fields.capacity ?? current.capacity) -
        (fields.occupiedCount ?? current.occupiedCount) -
        held.length;
      if (
        remaining < 0 &&
        (fields.capacity !== undefined || fields.occupiedCount !== undefined)
      )
        invalid(
          fields.capacity !== undefined ? 'capacity' : 'occupiedCount',
          '기배치 인원과 배정이 확보한 자리를 보존해야 합니다.',
        );
      const replace =
        requirements !== undefined &&
        requirementsDiffer(await readRequirements(tx, id), requirements);
      if (held.length && (replace || conditionsChanged(current, fields)))
        throw new AuthError(
          409,
          'ACTIVE_ASSIGNMENT',
          '진행 중인 배정이 있어 근무조건을 변경할 수 없습니다.',
        );
      await checkReferences(tx, input);
      if (replace) {
        await tx
          .delete(jobRequirementItem)
          .where(eq(jobRequirementItem.jobId, id));
        await insertRequirements(tx, id, requirements);
      }
      if (Object.keys(fields).length || replace) {
        await tx
          .update(job)
          .set({
            ...fields,
            ...(replace ? { updatedAt: sql`CURRENT_TIMESTAMP` } : {}),
          })
          .where(eq(job.id, id));
      }
      return {
        id: String(id),
        status: fields.status ?? current.status,
        remaining,
      };
    });
  }
}
