import { and, eq, isNull } from 'drizzle-orm';
import { devLoginPhone } from '../auth/dev-test-phones.js';
import type { Database } from './database.tokens.js';
import { lockOtpScope } from '../auth/otp.service.js';
import { digest } from '../auth/tokens.js';
import type { AuthTransaction } from '../auth/session.service.js';
import {
  businessInquiry,
  businessProfile,
  member,
  orgStaff,
  seniorProfile,
} from './schema.js';

const samples = [
  {
    key: 'general',
    label: '일반 상담',
    status: 'RECEIVED',
    general: true,
    read: false,
  },
  {
    key: 'targeted',
    label: '인재 지정 상담',
    status: 'RECEIVED',
    general: false,
    read: true,
  },
  {
    key: 'completed',
    label: '연계 완료 사례',
    status: 'COMPLETED',
    general: false,
    read: true,
  },
  {
    key: 'closed',
    label: '연계 없이 종료한 사례',
    status: 'CLOSED',
    general: false,
    read: true,
  },
] as const;

export async function seedDevInquiries(db: Database) {
  await db.transaction(
    async (tx) => {
      await lockOtpScope(tx, 'dev-org-inquiries-seed');
      for (let slot = 0; slot < 10; slot++) await seedSlot(tx, slot);
    },
    { isolationLevel: 'read committed' },
  );
}

// 시드 키는 사용자가 바꾸는 상태·메모와 독립적이다.
async function seedSlot(tx: AuthTransaction, slot: number) {
  const [staff] = await tx
    .select({ id: orgStaff.id, org: orgStaff.organizationId })
    .from(orgStaff)
    .innerJoin(member, eq(orgStaff.memberId, member.id))
    .where(eq(member.phone, devLoginPhone('ORG_STAFF', slot)));
  const [company] = await tx
    .select({
      id: businessProfile.id,
      name: member.name,
      phone: member.phone,
      email: businessProfile.email,
    })
    .from(businessProfile)
    .innerJoin(member, eq(businessProfile.memberId, member.id))
    .where(eq(member.phone, devLoginPhone('BUSINESS', slot)));
  if (!staff || !company) return;
  const phone = '0009100000' + slot;
  // 통합 전 문의 시드가 직접 만든 예시 인재만 새 번호로 옮긴다. FK와 상담 기록은 보존한다.
  const [legacy] = await tx
    .select({ id: seniorProfile.id })
    .from(seniorProfile)
    .innerJoin(
      businessInquiry,
      eq(businessInquiry.seniorProfileId, seniorProfile.id),
    )
    .where(
      and(
        eq(seniorProfile.phone, '0009000000' + slot),
        eq(seniorProfile.name, '상담 예시 인재 ' + slot),
        isNull(seniorProfile.memberId),
        eq(businessInquiry.businessProfileId, company.id),
        eq(
          businessInquiry.requestKeyHash,
          digest('dev-org-inquiries-v1/' + slot + '/targeted'),
        ),
      ),
    );
  if (legacy) {
    const [occupied] = await tx
      .select({ id: seniorProfile.id })
      .from(seniorProfile)
      .where(eq(seniorProfile.phone, phone));
    if (!occupied)
      await tx
        .update(seniorProfile)
        .set({ phone })
        .where(eq(seniorProfile.id, legacy.id));
  }
  for (const sample of samples) {
    const requestKeyHash = digest(
      'dev-org-inquiries-v1/' + slot + '/' + sample.key,
    );
    const [existing] = await tx
      .select({ id: businessInquiry.id })
      .from(businessInquiry)
      .where(
        and(
          eq(businessInquiry.businessProfileId, company.id),
          eq(businessInquiry.requestKeyHash, requestKeyHash),
        ),
      );
    if (existing) continue;
    let seniorId: number | null = null;
    if (!sample.general) {
      // 로그인·가입 테스트 번호와 다른 기관 관리용 가상 인재다.

      const [profile] = await tx
        .select({ id: seniorProfile.id, org: seniorProfile.organizationId })
        .from(seniorProfile)
        .where(eq(seniorProfile.phone, phone));
      if (profile) {
        if (profile.org !== staff.org) continue;
        seniorId = profile.id;
      } else {
        const [created] = await tx
          .insert(seniorProfile)
          .values({
            name: '상담 예시 인재 ' + slot,
            phone,
            organizationId: staff.org,
          })
          .$returningId();
        seniorId = created.id;
      }
    }
    await tx.insert(businessInquiry).values({
      businessProfileId: company.id,
      requestKeyHash,
      seniorProfileId: seniorId,
      organizationId: sample.general ? null : staff.org,
      contactName: company.name ?? '예시 담당자',
      contactPhone: company.phone,
      contactEmail: company.email,
      supportRequested: sample.general,
      content: '[슬롯 ' + slot + '] ' + sample.label,
      status: sample.status,
      readAt: sample.read ? new Date() : null,
      readBy: sample.read ? staff.id : null,
    });
  }
}
