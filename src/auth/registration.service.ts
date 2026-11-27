import {
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';
import { eq, lt } from 'drizzle-orm';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import type { MemberRole } from '../db/enums.js';
import { phoneMode } from './dev-test-phones.js';
import { createAccount } from './create-account.js';
import {
  member,
  otpRequestLock,
  phoneVerification as otp,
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
import { SessionService } from './session.service.js';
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
    apiKey?: string,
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
        const mode = phoneMode(proof.phone, role, apiKey);
        if (mode === 'preview')
          throw new AuthError(
            409,
            'DEV_SIGNUP_PREVIEW',
            '가입 입력을 확인했습니다. 테스트 계정은 생성하지 않습니다.',
          );
        if (mode === 'login') throw invalidSignup();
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
        const memberId = await createAccount(tx, role, proof.phone, input, now);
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
}
