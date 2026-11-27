import { Injectable, Inject } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { AuthError } from '../auth/auth-error.js';
import type { AuthenticatedRequest } from '../auth/session-auth.guard.js';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import type { BusinessInquiryStatus } from '../db/enums.js';
import {
  businessInquiry as inquiry,
  businessProfile,
  orgStaff,
} from '../db/schema.js';
import {
  encodeCursor,
  listInput,
  notFound,
  type Target,
} from './org-inquiries.input.js';

const visible = (org: number) =>
  or(eq(inquiry.organizationId, org), isNull(inquiry.organizationId));
const visibleId = (org: number, id: number) =>
  and(visible(org), eq(inquiry.id, id));
const summary = {
  id: inquiry.id,
  companyName: businessProfile.companyName,
  seniorProfileId: inquiry.seniorProfileId,
  status: inquiry.status,
  readAt: inquiry.readAt,
  createdAt: inquiry.createdAt,
};
const sources: Record<Target, readonly BusinessInquiryStatus[]> = {
  IN_PROGRESS: ['RECEIVED', 'COMPLETED', 'CLOSED'],
  COMPLETED: ['IN_PROGRESS'],
  CLOSED: ['RECEIVED', 'IN_PROGRESS'],
};
function stringId(id: number | null) {
  return id === null ? null : String(id);
}
@Injectable()
export class OrgInquiriesService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}
  async staff(user: AuthenticatedRequest['user']) {
    const forbidden = () =>
      new AuthError(403, 'FORBIDDEN', '기관 실무자 권한이 필요합니다.');
    if (user.role !== 'ORG_STAFF') throw forbidden();
    const [staff] = await this.db
      .select({ id: orgStaff.id, organizationId: orgStaff.organizationId })
      .from(orgStaff)
      .where(eq(orgStaff.memberId, user.memberId));
    if (!staff) throw forbidden();
    return staff;
  }
  async list(org: number, query: Record<string, unknown>) {
    const { status, limit, after } = listInput(query, org);
    const filter =
      status === 'DONE'
        ? inArray(inquiry.status, ['COMPLETED', 'CLOSED'])
        : status
          ? eq(inquiry.status, status)
          : undefined;
    const before =
      after &&
      or(
        lt(inquiry.createdAt, after.createdAt),
        and(eq(inquiry.createdAt, after.createdAt), lt(inquiry.id, after.id)),
      );
    return this.db.transaction(
      async (tx) => {
        const groups = await tx
          .select({ status: inquiry.status, n: count() })
          .from(inquiry)
          .where(visible(org))
          .groupBy(inquiry.status);
        const totals = new Map(groups.map((row) => [row.status, row.n]));
        const counts = {
          total: groups.reduce((sum, row) => sum + row.n, 0),
          received: totals.get('RECEIVED') ?? 0,
          inProgress: totals.get('IN_PROGRESS') ?? 0,
          completed: totals.get('COMPLETED') ?? 0,
          closed: totals.get('CLOSED') ?? 0,
        };
        const rows = await tx
          .select(summary)
          .from(inquiry)
          .innerJoin(
            businessProfile,
            eq(inquiry.businessProfileId, businessProfile.id),
          )
          .where(and(visible(org), filter, before))
          .orderBy(desc(inquiry.createdAt), desc(inquiry.id))
          .limit(limit + 1);
        const page = rows.slice(0, limit);
        const last = page.at(-1);
        return {
          counts,
          items: page.map((row) => ({
            ...row,
            id: String(row.id),
            seniorProfileId: stringId(row.seniorProfileId),
          })),
          nextCursor:
            rows.length > limit && last
              ? encodeCursor(org, status, last.createdAt, last.id)
              : null,
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }
  async detail(org: number, id: number) {
    const [row] = await this.db
      .select({
        ...summary,
        businessProfileId: inquiry.businessProfileId,
        organizationId: inquiry.organizationId,
        contactName: inquiry.contactName,
        contactPhone: inquiry.contactPhone,
        contactEmail: inquiry.contactEmail,
        supportRequested: inquiry.supportRequested,
        content: inquiry.content,
        readBy: inquiry.readBy,
        memo: inquiry.memo,
        updatedAt: inquiry.updatedAt,
      })
      .from(inquiry)
      .innerJoin(
        businessProfile,
        eq(inquiry.businessProfileId, businessProfile.id),
      )
      .where(visibleId(org, id));
    if (!row) throw notFound();
    return {
      ...row,
      id: String(id),
      businessProfileId: String(row.businessProfileId),
      seniorProfileId: stringId(row.seniorProfileId),
      organizationId: stringId(row.organizationId),
      readBy: stringId(row.readBy),
    };
  }
  async markRead(staff: { id: number; organizationId: number }, id: number) {
    const scope = visibleId(staff.organizationId, id);
    const [result] = await this.db
      .update(inquiry)
      .set({ readAt: sql`CURRENT_TIMESTAMP`, readBy: staff.id })
      .where(and(scope, isNull(inquiry.readAt)));
    if (result.affectedRows === 0) {
      const [existing] = await this.db
        .select({ id: inquiry.id })
        .from(inquiry)
        .where(scope);
      if (!existing) throw notFound();
    }
  }
  async memo(org: number, id: number, memo: string | null) {
    const scope = visibleId(org, id);
    return this.db.transaction(async (tx) => {
      await tx.update(inquiry).set({ memo }).where(scope);
      const [row] = await tx
        .select({ memo: inquiry.memo, updatedAt: inquiry.updatedAt })
        .from(inquiry)
        .where(scope);
      if (!row) throw notFound();
      return { id: String(id), ...row };
    });
  }
  async transition(org: number, id: number, target: Target) {
    const scope = visibleId(org, id);
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ status: inquiry.status, updatedAt: inquiry.updatedAt })
        .from(inquiry)
        .where(scope)
        .for('update');
      if (!row) throw notFound();
      if (row.status === target) return { id: String(id), ...row };
      if (!sources[target].includes(row.status))
        throw new AuthError(
          409,
          'INVALID_TRANSITION',
          '현재 문의 상태에서 허용되지 않는 전이입니다.',
        );
      await tx
        .update(inquiry)
        .set({ status: target })
        .where(and(scope, eq(inquiry.status, row.status)));
      const [saved] = await tx
        .select({ status: inquiry.status, updatedAt: inquiry.updatedAt })
        .from(inquiry)
        .where(scope);
      return { id: String(id), ...saved };
    });
  }
}
