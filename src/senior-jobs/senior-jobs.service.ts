import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  exists,
  getTableColumns,
  inArray,
  lt,
  sql,
} from 'drizzle-orm';
import { AuthError, unauthenticated } from '../auth/auth-error.js';
import type { AuthenticatedRequest } from '../auth/session-auth.guard.js';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import {
  job,
  jobAssignment,
  jobInterest,
  region,
  seniorProfile,
} from '../db/schema.js';
import { holdingJoin, stats, readRequirements } from '../db/job-reads.js';
import { encodeCursor } from '../org-jobs/org-jobs.input.js';
import { jobNotFound, type seniorFilters } from './senior-jobs.input.js';

type User = AuthenticatedRequest['user'];
const forbidden = () =>
  new AuthError(403, 'FORBIDDEN', '시니어 계정이 필요합니다.');

@Injectable()
export class SeniorJobsService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async profile(user: User | null, required: true): Promise<number>;
  async profile(user: User | null, required: boolean): Promise<number | null>;
  async profile(user: User | null, required: boolean) {
    if (user?.role !== 'SENIOR') {
      if (required) throw user ? forbidden() : unauthenticated();
      return null;
    }
    const [profile] = await this.db
      .select({ id: seniorProfile.id })
      .from(seniorProfile)
      .where(eq(seniorProfile.memberId, user.memberId));
    if (required && !profile) throw forbidden();
    return profile?.id ?? null;
  }

  private interested(profileId: number | null) {
    if (profileId === null) return sql<boolean>`false`.mapWith(Boolean);
    return exists(
      this.db
        .select({ id: jobInterest.id })
        .from(jobInterest)
        .where(
          and(
            eq(jobInterest.jobId, job.id),
            eq(jobInterest.seniorProfileId, profileId),
          ),
        ),
    ).mapWith(Boolean);
  }

  async list(
    profileId: number | null,
    filters: ReturnType<typeof seniorFilters>,
  ) {
    const { interestOnly, limit, before } = filters;
    const interested = this.interested(profileId);
    const rows = await this.db
      .select({
        id: job.id,
        title: job.title,
        programType: job.programType,
        description: job.description,
        regionId: job.regionId,
        workDays: job.workDays,
        timeSlot: job.timeSlot,
        regionLabel: sql<string>`concat_ws(' ', ${region.sido}, ${region.sigungu}, nullif(${region.dong}, ''))`,
        remaining: stats.remaining,
        interested,
      })
      .from(job)
      .innerJoin(region, eq(region.id, job.regionId))
      .leftJoin(jobAssignment, holdingJoin)
      .where(
        and(
          eq(job.status, 'OPEN'),
          interestOnly ? interested : undefined,
          before === undefined ? undefined : lt(job.id, before),
        ),
      )
      .groupBy(job.id, region.id)
      .orderBy(desc(job.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => ({
        ...row,
        id: String(row.id),
        regionId: String(row.regionId),
      })),
      nextCursor:
        rows.length > limit ? encodeCursor(page[page.length - 1].id) : null,
    };
  }

  detail(profileId: number | null, id: number) {
    return this.db.transaction(
      async (tx) => {
        const { jobType: _jobType, ...fields } = getTableColumns(job);
        const [row] = await tx
          .select({
            ...fields,
            ...stats,
            interested: this.interested(profileId),
          })
          .from(job)
          .leftJoin(jobAssignment, holdingJoin)
          .where(and(eq(job.id, id), eq(job.status, 'OPEN')))
          .groupBy(job.id);
        if (!row) throw jobNotFound();
        const requirements = await readRequirements(tx, id);
        return {
          ...row,
          id: String(row.id),
          organizationId: String(row.organizationId),
          regionId: String(row.regionId),
          requirements: requirements.map((item) => ({
            ...item,
            profileItemId: String(item.profileItemId),
          })),
        };
      },
      { isolationLevel: 'repeatable read' },
    );
  }

  changeInterest(profileId: number, id: number, register: boolean) {
    return this.db.transaction(async (tx) => {
      const [target] = await tx
        .select({ id: job.id })
        .from(job)
        .where(
          and(
            eq(job.id, id),
            register
              ? eq(job.status, 'OPEN')
              : inArray(job.status, ['OPEN', 'CLOSED']),
          ),
        )
        .for('share');
      if (!target) throw jobNotFound();
      if (register) {
        await tx
          .insert(jobInterest)
          .values({ seniorProfileId: profileId, jobId: id })
          .onDuplicateKeyUpdate({ set: { id: sql`${jobInterest.id}` } });
      } else {
        await tx
          .delete(jobInterest)
          .where(
            and(
              eq(jobInterest.seniorProfileId, profileId),
              eq(jobInterest.jobId, id),
            ),
          );
      }
    });
  }
}
