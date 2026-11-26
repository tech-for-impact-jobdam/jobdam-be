import {
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';
import { eq, lt, sql } from 'drizzle-orm';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import type { MemberRole } from '../db/enums.js';
import {
  businessProfile,
  consentEvent,
  member,
  organization,
  orgStaff,
  otpRequestLock,
  phoneVerification as otp,
  seniorProfile,
  signupReceipt,
} from '../db/schema.js';
import {
  AuthError,
  existingAccount,
  invalidSignup,
  roleConflict,
} from './auth-error.js';
import type { registrationInput } from './auth-input.js';
import { lockOtpScope } from './otp.service.js';
import { SessionService, type AuthTransaction } from './session.service.js';
import { digest, openSession, sealSession } from './tokens.js';

type Registration = ReturnType<typeof registrationInput>;

@Injectable()
export class RegistrationService implements OnModuleInit, OnModuleDestroy {
  private cleanup?: NodeJS.Timeout;
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  onModuleInit() {
    this.cleanup = setInterval(() => {
      void this.purgeExpired().catch(() =>
        Logger.warn(
          'Expired auth data cleanup deferred',
          'RegistrationService',
        ),
      );
    }, 15 * 60_000).unref();
  }
  onModuleDestroy() {
    clearInterval(this.cleanup);
  }

  private async purgeExpired() {
    await this.db
      .delete(signupReceipt)
      .where(lt(signupReceipt.expiresAt, new Date()));
    await this.db
      .delete(otpRequestLock)
      .where(lt(otpRequestLock.touchedAt, new Date(Date.now() - 86_400_000)));
  }

  async register(
    role: MemberRole,
    signupToken: string | null,
    key: string,
    input: Registration,
  ) {
    if (!signupToken) throw invalidSignup();
    const proofHash = digest(signupToken);
    const keyHash = digest(key);
    const { bodyHash } = input;
    return this.db.transaction(
      async (tx) => {
        const [source] = await tx
          .select({ phone: otp.phone })
          .from(otp)
          .where(eq(otp.signupTokenHash, proofHash));
        if (!source) throw invalidSignup();
        await lockOtpScope(tx, 'phone:' + source.phone);
        const [proof] = await tx
          .select()
          .from(otp)
          .where(eq(otp.signupTokenHash, proofHash))
          .for('update');
        const now = new Date();
        if (!proof?.signupExpiresAt || proof.signupExpiresAt <= now)
          throw invalidSignup();
        if (proof.role !== role) throw roleConflict();
        if (proof.signupUsedAt) {
          // Session deletion cascades to its receipt, so logout cannot be undone.
          const [receipt] = await tx
            .select()
            .from(signupReceipt)
            .where(eq(signupReceipt.verificationId, proof.id))
            .for('update');
          if (!receipt || receipt.requestKeyHash !== keyHash)
            throw invalidSignup();
          if (receipt.bodyHash !== bodyHash)
            throw new AuthError(
              409,
              'IDEMPOTENCY_KEY_CONFLICT',
              '요청 키가 이전 요청과 충돌합니다.',
            );
          return { sessionId: openSession(receipt.sealedSession, proof.id) };
        }
        const [existing] = await tx
          .select()
          .from(member)
          .where(eq(member.phone, proof.phone));
        if (existing)
          throw existing.role === role ? existingAccount() : roleConflict();
        const [{ id: memberId }] = await tx
          .insert(member)
          .values({
            phone: proof.phone,
            role,
            name: input.name,
            termsAgreedAt: now,
            privacyAgreedAt: now,
            marketingAgreedAt: input.marketing ? now : null,
          })
          .$returningId();
        await this.createProfile(tx, role, memberId, proof.phone, input);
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
        const sessionId = await this.sessions.issue(tx, memberId);
        await tx
          .update(otp)
          .set({ signupUsedAt: now })
          .where(eq(otp.id, proof.id));
        await tx.insert(signupReceipt).values({
          verificationId: proof.id,
          requestKeyHash: keyHash,
          bodyHash,
          sessionHash: digest(sessionId),
          sealedSession: sealSession(sessionId, proof.id),
          expiresAt: proof.signupExpiresAt,
        });
        return { sessionId };
      },
      { isolationLevel: 'read committed' },
    );
  }

  private async createProfile(
    tx: AuthTransaction,
    role: MemberRole,
    memberId: number,
    phone: string,
    input: Registration,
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
}
