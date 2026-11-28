import { and, eq } from 'drizzle-orm';
import { devLoginPhone } from '../auth/dev-test-phones.js';
import { lockOtpScope } from '../auth/otp.service.js';
import type { Database } from './database.tokens.js';
import {
  job,
  jobAssignment,
  member,
  orgStaff,
  region,
  seniorProfile,
} from './schema.js';

export function seedDevOffers(db: Database) {
  return db.transaction(
    async (tx) => {
      await lockOtpScope(tx, 'dev-senior-offers-seed');
      const [area] = await tx
        .select({ id: region.id })
        .from(region)
        .where(
          and(
            eq(region.sido, '대전광역시'),
            eq(region.sigungu, '중구'),
            eq(region.dong, ''),
          ),
        );
      if (!area) throw new Error('제안 시드의 기준 지역이 필요합니다.');
      // 0번은 작성 중 프로필, 1·2번은 수락·거절, 3번은 기관 승인 대기.
      for (const slot of [1, 2, 3]) {
        const [owner] = await tx
          .select()
          .from(seniorProfile)
          .where(eq(seniorProfile.phone, devLoginPhone('SENIOR', slot)))
          .for('update');
        if (
          !owner?.memberId ||
          owner.organizationId !== null ||
          owner.applicationStatus !== 'NOT_APPLIED' ||
          owner.assignmentStatus !== 'UNASSIGNED'
        )
          continue;
        const [existing] = await tx
          .select({ id: jobAssignment.id })
          .from(jobAssignment)
          .where(eq(jobAssignment.seniorProfileId, owner.id))
          .limit(1);
        if (existing) continue;
        const [staff] = await tx
          .select({ id: orgStaff.id, org: orgStaff.organizationId })
          .from(orgStaff)
          .innerJoin(member, eq(member.id, orgStaff.memberId))
          .where(eq(member.phone, devLoginPhone('ORG_STAFF', slot)));
        if (!staff) throw new Error('제안 시드의 실무자 계정이 필요합니다.');
        const conditions = {
          title: '[제안 예시 ' + slot + '] 도서 정리',
          description: '반납 도서를 정리합니다.',
          address: '예시로 12',
          addressDetail: null,
          workDays: ['MON', 'WED'],
          workStartTime: '09:00:00',
          workEndTime: '12:00:00',
          payAmount: null,
          payType: 'MONTHLY' as const,
          payNote: null,
          supportNote: '중간 휴식 가능',
        };
        const [position] = await tx
          .insert(job)
          .values({
            ...conditions,
            organizationId: staff.org,
            regionId: area.id,
            programType: 'PUBLIC_SERVICE',
            jobType: 'TYPE_1',
            capacity: 2,
          })
          .$returningId();
        const sent = slot !== 3;
        await tx.insert(jobAssignment).values({
          seniorProfileId: owner.id,
          jobId: position.id,
          status: sent ? 'PROPOSED' : 'PENDING_APPROVAL',
          proposedAt: sent ? new Date() : null,
          proposedBy: sent ? staff.id : null,
          proposalNote: sent ? '안내데스크로 오세요.' : null,
          jobSnapshot: sent ? { id: String(position.id), ...conditions } : null,
        });
        await tx
          .update(seniorProfile)
          .set({
            organizationId: staff.org,
            applicationStatus: 'SELECTED',
            assignmentStatus: sent ? 'PENDING' : 'UNASSIGNED',
          })
          .where(eq(seniorProfile.id, owner.id));
      }
    },
    { isolationLevel: 'read committed' },
  );
}
