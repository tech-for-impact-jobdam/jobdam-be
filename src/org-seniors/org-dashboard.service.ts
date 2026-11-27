import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from 'drizzle-orm';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import { CAPACITY_HOLDING_ASSIGNMENT_STATUSES } from '../db/enums.js';
import {
  businessInquiry as inquiry,
  job,
  jobAssignment as offer,
  matchingRun,
  seniorProfile as senior,
} from '../db/schema.js';
@Injectable()
export class OrgDashboardService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}
  async read(org: number, name: string) {
    return this.db.transaction(
      async (tx) => {
        const groups = await tx
          .select({
            status: inquiry.status,
            unread:
              sql<number>`count(case when ${inquiry.readAt} is null then 1 end)`.mapWith(
                Number,
              ),
            n: count(),
          })
          .from(inquiry)
          .where(
            or(eq(inquiry.organizationId, org), isNull(inquiry.organizationId)),
          )
          .groupBy(inquiry.status);
        const inquiries = {
          total: 0,
          unread: 0,
          received: 0,
          inProgress: 0,
          completed: 0,
          closed: 0,
        };
        const keys = {
          RECEIVED: 'received',
          IN_PROGRESS: 'inProgress',
          COMPLETED: 'completed',
          CLOSED: 'closed',
        } as const;
        for (const g of groups) {
          inquiries.total += g.n;
          inquiries.unread += g.unread;
          inquiries[keys[g.status]] = g.n;
        }
        const vacancies = tx
          .select({
            remaining:
              sql<number>`${job.capacity}-${job.occupiedCount}-cast(count(${offer.id}) as signed)`.as(
                'remaining',
              ),
          })
          .from(job)
          .leftJoin(
            offer,
            and(
              eq(offer.jobId, job.id),
              inArray(offer.status, CAPACITY_HOLDING_ASSIGNMENT_STATUSES),
            ),
          )
          .where(and(eq(job.organizationId, org), eq(job.status, 'OPEN')))
          .groupBy(job.id)
          .as('vacancies');
        const [jobs] = await tx
          .select({
            remaining:
              sql<number>`coalesce(sum(${vacancies.remaining}),0)`.mapWith(
                Number,
              ),
          })
          .from(vacancies);
        const recentOffers = await tx
          .select({ name: senior.name, status: offer.status })
          .from(offer)
          .innerJoin(job, eq(job.id, offer.jobId))
          .innerJoin(senior, eq(senior.id, offer.seniorProfileId))
          .where(
            and(
              eq(job.organizationId, org),
              eq(senior.organizationId, org),
              isNotNull(offer.proposedAt),
              or(
                inArray(offer.status, ['PROPOSED', 'ACCEPTED', 'REJECTED']),
                and(
                  eq(offer.status, 'CANCELED'),
                  or(isNotNull(offer.proposedBy), isNotNull(offer.respondedAt)),
                ),
              ),
            ),
          )
          .orderBy(desc(offer.proposedAt), desc(offer.id))
          .limit(4);
        const [run] = await tx
          .select({ id: matchingRun.id })
          .from(matchingRun)
          .where(
            and(
              eq(matchingRun.organizationId, org),
              eq(matchingRun.status, 'COMPLETED'),
            ),
          )
          .limit(1);
        const active = tx
          .select({ id: offer.seniorProfileId, status: offer.status })
          .from(offer)
          .innerJoin(job, eq(job.id, offer.jobId))
          .where(
            and(
              eq(job.organizationId, org),
              inArray(offer.status, ['PROPOSED', 'ACCEPTED']),
            ),
          )
          .as('active');
        const [counts] = await tx
          .select({
            pending:
              sql<number>`count(case when ${active.status}='PROPOSED' then 1 end)`.mapWith(
                Number,
              ),
            confirmed:
              sql<number>`count(case when ${active.status}='ACCEPTED' then 1 end)`.mapWith(
                Number,
              ),
            unassigned:
              sql<number>`count(case when ${active.id} is null then 1 end)`.mapWith(
                Number,
              ),
          })
          .from(senior)
          .leftJoin(active, eq(active.id, senior.id))
          .where(eq(senior.organizationId, org));
        return {
          organization: { name },
          assignments:
            run || counts.pending || counts.confirmed || recentOffers.length
              ? counts
              : null,
          jobs,
          inquiries,
          recentOffers,
        };
      },
      { isolationLevel: 'repeatable read' },
    );
  }
}
