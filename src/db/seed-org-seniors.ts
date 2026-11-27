import { and, asc, eq, like } from 'drizzle-orm';
import { lockOtpScope } from '../auth/otp.service.js';
import { devLoginPhone } from '../auth/dev-test-phones.js';
import type { Database } from './database.tokens.js';
import {
  member,
  orgStaff,
  profileField,
  profileItem,
  seniorExperience,
  seniorProfile,
  seniorProfileAnswer,
} from './schema.js';
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
const samples = [
  { name: '한봄결', title: '도서 정리', type: 'TYPE_1' },
  { name: '문가람', title: '방문객 안내', type: 'TYPE_2' },
  { name: '유다온', title: '급식 보조', type: 'TYPE_3' },
  { name: '서하늘', title: '재고 확인', type: null },
] as const;
export function seedOrgSeniors(db: Database) {
  return db.transaction(
    async (tx) => {
      await lockOtpScope(tx, 'dev-org-seniors-seed');
      await insertMissingProfiles(tx);
    },
    { isolationLevel: 'read committed' },
  );
}

async function insertMissingProfiles(tx: Tx) {
  const phones = new Set(
    (
      await tx
        .select({ phone: seniorProfile.phone })
        .from(seniorProfile)
        .where(like(seniorProfile.phone, '00090000%'))
    ).map((row) => row.phone),
  );
  const items = await tx
    .select({
      id: profileItem.id,
      question: profileItem.questionCode,
      field: profileField.id,
    })
    .from(profileItem)
    .innerJoin(profileField, eq(profileField.id, profileItem.profileFieldId))
    .where(eq(profileField.isRequired, true))
    .orderBy(asc(profileItem.id));
  const questions = new Map<string, number>();
  for (const item of items) {
    const key = item.field + '/' + item.question;
    if (!questions.has(key)) questions.set(key, item.id);
  }
  for (let slot = 0; slot < 10; slot++) {
    const [staff] = await tx
      .select({ org: orgStaff.organizationId })
      .from(orgStaff)
      .innerJoin(member, eq(member.id, orgStaff.memberId))
      .where(
        and(
          eq(member.phone, devLoginPhone('ORG_STAFF', slot)),
          eq(member.role, 'ORG_STAFF'),
        ),
      );
    if (!staff) continue;
    for (const [index, sample] of samples.entries()) {
      const phone = '00090000' + slot + '0' + index;
      if (phones.has(phone)) continue;
      const [profile] = await tx
        .insert(seniorProfile)
        .values({
          name: sample.name,
          phone,
          organizationId: staff.org,
          regionAny: true,
          participationType: sample.type,
          applicationStatus: 'RECEIVED',
        })
        .$returningId();
      await tx.insert(seniorExperience).values({
        seniorProfileId: profile.id,
        title: sample.title,
        experienceType: 'CAREER',
        source: 'ORG',
      });
      if (sample.type && questions.size)
        await tx.insert(seniorProfileAnswer).values(
          [...questions.values()].map((profileItemId) => ({
            seniorProfileId: profile.id,
            profileItemId,
            level: 1,
            source: 'ORG' as const,
          })),
        );
    }
  }
}
