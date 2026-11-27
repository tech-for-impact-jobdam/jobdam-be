import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { AuthTransaction } from '../auth/session.service.js';
import { devLoginPhone } from '../auth/dev-test-phones.js';
import { lockOtpScope } from '../auth/otp.service.js';
import type { Database } from './database.tokens.js';
import {
  job,
  jobAssignment,
  jobInterest,
  jobRequirementItem,
  member,
  orgStaff,
  profileItem,
  region,
  seniorProfile,
} from './schema.js';

const statuses = [
  'PENDING_APPROVAL',
  'PROPOSED',
  'ACCEPTED',
  'ACCEPTED',
  'ACCEPTED',
] as const;

// 기관 인력풀과 겹치는 슬롯 0의 네 번호만 별도 대역으로 옮긴다.
function fixturePhone(slot: number, index: number) {
  return slot === 0 && index < 4
    ? `0009200000${index}`
    : `0009000${slot}00${index}`;
}

async function moveLegacyPhones(tx: AuthTransaction, anchorId: number) {
  // 다섯 번째 번호는 이전 시드에도 고유하다. 같은 일자리에 배정된 기존 프로필의 ID를 보존한다.
  const anchorJobs = tx
    .select({ id: jobAssignment.jobId })
    .from(jobAssignment)
    .where(eq(jobAssignment.seniorProfileId, anchorId));
  const assigned = tx
    .select({ id: jobAssignment.seniorProfileId })
    .from(jobAssignment)
    .where(inArray(jobAssignment.jobId, anchorJobs));
  for (let index = 0; index < 4; index++) {
    const phone = fixturePhone(0, index);
    const [moved] = await tx
      .select({ id: seniorProfile.id })
      .from(seniorProfile)
      .where(eq(seniorProfile.phone, phone));
    if (moved) continue;
    await tx
      .update(seniorProfile)
      .set({ phone })
      .where(
        and(
          eq(seniorProfile.phone, `0009000000${index}`),
          isNull(seniorProfile.memberId),
          inArray(seniorProfile.id, assigned),
        ),
      );
  }
}

export async function seedDevJobInterests(db: Database) {
  return db.transaction(
    async (tx) => {
      await lockOtpScope(tx, 'dev-job-interest-seed');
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
      const [item] = await tx
        .select({ id: profileItem.id })
        .from(profileItem)
        .where(eq(profileItem.code, 'WORK_DAY_MON'));
      if (!area || !item) throw new Error('Missing job fixture reference data');
      for (let slot = 0; slot < 10; slot++) {
        // 로그인·가입용 번호 범위 밖의 고정 배정 프로필로 최초 생성 여부를 판별한다.
        // 일자리명 변경, 모집 종료, 관심 해제 이후에도 시드를 다시 적용하지 않는다.
        const [existing] = await tx
          .select({ id: seniorProfile.id })
          .from(seniorProfile)
          .where(
            eq(seniorProfile.phone, fixturePhone(slot, slot === 0 ? 4 : 0)),
          );
        if (existing) {
          if (slot === 0) await moveLegacyPhones(tx, existing.id);
          continue;
        }
        const [staff] = await tx
          .select({ id: orgStaff.id, organizationId: orgStaff.organizationId })
          .from(orgStaff)
          .innerJoin(member, eq(member.id, orgStaff.memberId))
          .where(eq(member.phone, devLoginPhone('ORG_STAFF', slot)));
        const [owner] = await tx
          .select({ id: seniorProfile.id })
          .from(seniorProfile)
          .innerJoin(member, eq(member.id, seniorProfile.memberId))
          .where(eq(member.phone, devLoginPhone('SENIOR', slot)));
        if (!staff || !owner)
          throw new Error('Missing dev accounts for job fixture slot ' + slot);
        const base = {
          organizationId: staff.organizationId,
          programType: 'PUBLIC_SERVICE' as const,
          jobType: 'TYPE_1' as const,
          regionId: area.id,
          workDays: ['MON', 'WED'],
          capacity: 8,
          occupiedCount: 2,
        };
        const [open] = await tx
          .insert(job)
          .values({
            ...base,
            title: `[예시 ${slot}] 복지관 안내`,
            description: '방문객 안내와 접수 보조',
            timeSlot: 'MORNING',
          })
          .$returningId();
        await tx.insert(job).values({
          ...base,
          title: `[예시 ${slot}] 모집 종료 안내`,
          status: 'CLOSED',
        });
        await tx.insert(jobRequirementItem).values({
          jobId: open.id,
          profileItemId: item.id,
          requirementLevel: 'REQUIRED',
          requiredLevel: 1,
        });
        for (const [index, status] of statuses.entries()) {
          const [profile] = await tx
            .insert(seniorProfile)
            .values({
              organizationId: staff.organizationId,
              phone: fixturePhone(slot, index),
              name: `예시 배정 ${slot}-${index}`,
            })
            .$returningId();
          await tx.insert(jobAssignment).values({
            jobId: open.id,
            seniorProfileId: profile.id,
            status,
            proposedBy: status === 'PENDING_APPROVAL' ? null : staff.id,
            proposedAt: status === 'PENDING_APPROVAL' ? null : new Date(),
            respondedAt: status === 'ACCEPTED' ? new Date() : null,
          });
        }
        await tx
          .insert(jobInterest)
          .values({ jobId: open.id, seniorProfileId: owner.id });
      }
    },
    { isolationLevel: 'read committed' },
  );
}
