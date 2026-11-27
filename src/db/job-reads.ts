import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from './database.tokens.js';
import { CAPACITY_HOLDING_ASSIGNMENT_STATUSES } from './enums.js';
import { job, jobAssignment, jobRequirementItem } from './schema.js';
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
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
export const holdingJoin = and(
  eq(jobAssignment.jobId, job.id),
  inArray(jobAssignment.status, CAPACITY_HOLDING_ASSIGNMENT_STATUSES),
);
export const stats = { pending, confirmed, remaining };
const requirementFields = {
  profileItemId: jobRequirementItem.profileItemId,
  requirementLevel: jobRequirementItem.requirementLevel,
  requiredLevel: jobRequirementItem.requiredLevel,
};
export function readRequirements(db: Tx, jobId: number) {
  return db
    .select(requirementFields)
    .from(jobRequirementItem)
    .where(eq(jobRequirementItem.jobId, jobId))
    .orderBy(asc(jobRequirementItem.profileItemId));
}
