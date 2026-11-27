import { eq, sql } from 'drizzle-orm';
import type { MemberRole } from '../db/enums.js';
import {
  businessProfile,
  consentEvent,
  member,
  organization,
  orgStaff,
  seniorProfile,
} from '../db/schema.js';
import { existingAccount } from './auth-error.js';
import type { registrationInput } from './auth-input.js';
import type { AuthTransaction } from './session.service.js';

type Registration = ReturnType<typeof registrationInput>;

export async function createAccount(
  tx: AuthTransaction,
  role: MemberRole,
  phone: string,
  input: Omit<Registration, 'bodyHash'>,
  now: Date,
) {
  const [{ id: memberId }] = await tx
    .insert(member)
    .values({
      phone,
      role,
      name: input.name,
      termsAgreedAt: now,
      privacyAgreedAt: now,
      marketingAgreedAt: input.marketing ? now : null,
    })
    .$returningId();
  await createProfile(tx, role, memberId, phone, input);
  const purposes = [
    'TERMS',
    'PRIVACY',
    ...(input.marketing ? ['MARKETING' as const] : []),
  ] as const;
  await tx.insert(consentEvent).values(
    purposes.map((purpose) => ({
      memberId,
      purpose,
      granted: true,
      version: purpose.toLowerCase() + '-v1',
      createdAt: now,
    })),
  );
  return memberId;
}

async function createProfile(
  tx: AuthTransaction,
  role: MemberRole,
  memberId: number,
  phone: string,
  input: Omit<Registration, 'bodyHash'>,
) {
  if (role === 'BUSINESS') {
    await tx.insert(businessProfile).values({
      memberId,
      companyName: input.affiliation!,
      email: input.email,
    });
    return;
  }
  if (role === 'ORG_STAFF') {
    const name = input.affiliation!;
    await tx
      .insert(organization)
      .values({ name })
      .onDuplicateKeyUpdate({ set: { id: sql`${organization.id}` } });
    const [org] = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.name, name));
    await tx
      .insert(orgStaff)
      .values({ memberId, organizationId: org.id, email: input.email });
    return;
  }
  const [profile] = await tx
    .select()
    .from(seniorProfile)
    .where(eq(seniorProfile.phone, phone))
    .for('update');
  if (!profile) {
    await tx
      .insert(seniorProfile)
      .values({ memberId, phone, name: input.name });
  } else {
    if (profile.memberId !== null) throw existingAccount();
    await tx
      .update(seniorProfile)
      .set({ memberId, name: input.name })
      .where(eq(seniorProfile.id, profile.id));
  }
}
