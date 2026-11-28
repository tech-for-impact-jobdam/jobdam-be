import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { AuthError } from '../auth/auth-error.js';
import type { AuthenticatedRequest } from '../auth/session-auth.guard.js';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import {
  job,
  jobAssignment as offer,
  seniorProfile as senior,
  offerResponseReceipt as receipt,
} from '../db/schema.js';
import { missingOffer, offerId, responseInput } from './senior-offers.input.js';

const delivered = and(
  isNotNull(offer.proposedAt),
  inArray(offer.status, ['PROPOSED', 'ACCEPTED', 'REJECTED', 'CANCELED']),
);
function memberId(user: AuthenticatedRequest['user']) {
  if (user.role !== 'SENIOR')
    throw new AuthError(403, 'FORBIDDEN', '시니어 권한이 필요합니다.');
  return user.memberId;
}
function snapshot(row: Record<string, unknown> | null, jobId: number) {
  if (
    !row ||
    typeof row.title !== 'string' ||
    (row.payType !== 'MONTHLY' && row.payType !== 'HOURLY')
  )
    return null;
  const text = (key: string) =>
    typeof row[key] === 'string' ? row[key] : null;
  const amount = row.payAmount;
  return {
    id: String(jobId),
    title: row.title,
    description: text('description'),
    address: text('address'),
    addressDetail: text('addressDetail'),
    workDays: Array.isArray(row.workDays)
      ? row.workDays.filter((day): day is string => typeof day === 'string')
      : [],
    workStartTime: text('workStartTime'),
    workEndTime: text('workEndTime'),
    payType: row.payType,
    payAmount:
      (typeof amount === 'number' ||
        (typeof amount === 'string' && amount.trim() !== '')) &&
      Number.isFinite(Number(amount))
        ? Number(amount)
        : null,
    payNote: text('payNote'),
    supportNote: text('supportNote'),
  };
}
@Injectable()
export class SeniorOffersService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}
  async summary(user: AuthenticatedRequest['user']) {
    const [row] = await this.db
      .select({
        displayName: senior.name,
        applicationStatus: senior.applicationStatus,
        assignmentStatus: senior.assignmentStatus,
        activeId: offer.id,
        jobId: offer.jobId,
        title: job.title,
        status: offer.status,
        snapshot: offer.jobSnapshot,
      })
      .from(senior)
      .leftJoin(
        offer,
        and(eq(offer.activeSeniorId, senior.id), isNotNull(offer.proposedAt)),
      )
      .leftJoin(job, eq(job.id, offer.jobId))
      .where(eq(senior.memberId, memberId(user)));
    if (!row)
      throw new AuthError(403, 'FORBIDDEN', '시니어 프로필이 필요합니다.');
    const { displayName, applicationStatus, assignmentStatus } = row;
    if (
      row.activeId !== null &&
      row.jobId !== null &&
      (row.status === 'ACCEPTED' || row.status === 'PROPOSED')
    ) {
      const jobSnapshot = snapshot(row.snapshot, row.jobId);
      return {
        displayName,
        applicationStatus,
        assignmentStatus,
        homeState: row.status === 'ACCEPTED' ? 'CONFIRMED' : 'OFFERED',
        offer: {
          id: String(row.activeId),
          title: jobSnapshot?.title ?? row.title,
          status: row.status,
          jobSnapshot,
        },
      };
    }
    // 회차별 배정 기간이 연결될 때까지 선발 상태만으로 대기 카드를 만들지 않는다.
    const reviewing =
      applicationStatus === 'RECEIVED' || applicationStatus === 'SCREENING';
    return {
      displayName,
      applicationStatus,
      assignmentStatus,
      homeState: reviewing ? 'UNDER_REVIEW' : 'PROFILE',
      offer: null,
    };
  }
  async detail(user: AuthenticatedRequest['user'], rawId: string) {
    const owner = memberId(user);
    const [row] = await this.db
      .select({
        id: offer.id,
        jobId: offer.jobId,
        status: offer.status,
        proposedAt: offer.proposedAt,
        respondedAt: offer.respondedAt,
        proposalNote: offer.proposalNote,
        rejectReason: offer.rejectReason,
        rejectReasonNote: offer.rejectReasonNote,
        jobSnapshot: offer.jobSnapshot,
      })
      .from(offer)
      .innerJoin(senior, eq(senior.id, offer.seniorProfileId))
      .where(
        and(
          eq(senior.memberId, owner),
          eq(offer.id, offerId(rawId)),
          delivered,
        ),
      );
    if (!row) throw missingOffer();
    const { rejectReasonNote, ...detail } = row;
    return {
      ...detail,
      rejectReason:
        row.rejectReason === 'OTHER'
          ? (rejectReasonNote ?? row.rejectReason)
          : row.rejectReason,
      id: String(row.id),
      jobId: String(row.jobId),
      jobSnapshot: snapshot(row.jobSnapshot, row.jobId),
    };
  }
  async respond(
    user: AuthenticatedRequest['user'],
    rawId: string,
    key: string | undefined,
    body: unknown,
  ) {
    const owner = memberId(user);
    const id = offerId(rawId);
    return this.db.transaction(
      async (tx) => {
        const [profile] = await tx
          .select({ id: senior.id })
          .from(senior)
          .where(eq(senior.memberId, owner))
          .for('update');
        if (!profile) throw missingOffer();
        const scope = and(
          eq(offer.id, id),
          eq(offer.seniorProfileId, profile.id),
          delivered,
        );
        const [current] = await tx
          .select({ status: offer.status })
          .from(offer)
          .where(scope)
          .for('update');
        if (!current) throw missingOffer();
        const input = responseInput(key, body);
        const [prior] = await tx
          .select()
          .from(receipt)
          .where(
            and(
              eq(receipt.seniorProfileId, profile.id),
              eq(receipt.keyHash, input.keyHash),
            ),
          );
        if (prior) {
          if (prior.offerId !== id || prior.bodyHash !== input.bodyHash)
            throw new AuthError(
              409,
              'IDEMPOTENCY_KEY_CONFLICT',
              '같은 키로 다른 요청을 보냈습니다.',
            );
          return prior.result;
        }
        if (current.status !== 'PROPOSED')
          throw new AuthError(
            409,
            'OFFER_ALREADY_CLOSED',
            '이미 응답하거나 기관에서 종료한 제안입니다.',
          );
        const status = input.accepted ? 'ACCEPTED' : 'REJECTED';
        const assignmentStatus = input.accepted ? 'CONFIRMED' : 'UNASSIGNED';
        const respondedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
        await tx
          .update(offer)
          .set({
            status,
            respondedAt,
            rejectReason: input.reason,
            rejectReasonNote: input.reasonNote,
          })
          .where(and(scope, eq(offer.status, 'PROPOSED')));
        await tx
          .update(senior)
          .set({ assignmentStatus })
          .where(eq(senior.id, profile.id));
        const result = {
          offerId: String(id),
          status,
          assignmentStatus,
          respondedAt: respondedAt.toISOString(),
        };
        await tx.insert(receipt).values({
          seniorProfileId: profile.id,
          offerId: id,
          keyHash: input.keyHash,
          bodyHash: input.bodyHash,
          result,
        });
        return result;
      },
      { isolationLevel: 'read committed' },
    );
  }
}
