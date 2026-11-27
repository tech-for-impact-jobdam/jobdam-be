import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gte, inArray } from 'drizzle-orm';
import { randomInt, timingSafeEqual } from 'node:crypto';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import {
  member,
  otpRequestLock,
  phoneVerification as otp,
} from '../db/schema.js';
import {
  AuthError,
  existingAccount,
  invalidOtp,
  roleConflict,
  smsUnavailable,
} from './auth-error.js';
import { type challengeInput } from './auth-input.js';
import { phoneMode } from './dev-test-phones.js';
import { SessionService, type AuthTransaction } from './session.service.js';
import { SmsService } from './sms.service.js';
import { digest, otpHash, token } from './tokens.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export async function lockOtpScope(tx: AuthTransaction, scope: string) {
  const now = new Date();
  await tx
    .insert(otpRequestLock)
    .values({ scope: digest(scope), touchedAt: now })
    .onDuplicateKeyUpdate({ set: { touchedAt: now } });
}
function retryAfter(date: Date) {
  return new AuthError(
    429,
    'OTP_RESEND_TOO_SOON',
    '잠시 후 인증번호를 다시 요청해 주세요.',
    { resendAvailableAt: date.toISOString() },
  );
}

@Injectable()
export class OtpService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(SmsService) private readonly sms: SmsService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  async challenge(
    input: ReturnType<typeof challengeInput>,
    ip: string,
    apiKey?: string,
  ) {
    const { phone } = input;
    const sendSms = phoneMode(phone, input.role, apiKey) === 'sms';
    const code = sendSms
      ? String(randomInt(1_000_000)).padStart(6, '0')
      : '020718';
    // Commit the reservation before calling the provider. Other instances see it
    // during the request, but a network timeout never holds a DB connection.
    const reservation = await this.db.transaction(
      async (tx) => {
        await lockOtpScope(tx, 'ip:' + ip);
        await lockOtpScope(tx, 'phone:' + phone);
        const now = new Date(Math.floor(Date.now() / 1000) * 1000);
        const [last] = await tx
          .select()
          .from(otp)
          .where(
            and(
              eq(otp.phone, phone),
              inArray(otp.deliveryStatus, ['ACTIVE', 'PENDING']),
            ),
          )
          .orderBy(desc(otp.id))
          .limit(1);
        if (last && last.resendAvailableAt > now)
          throw retryAfter(last.resendAvailableAt);
        const since = new Date(now.getTime() - HOUR);
        const [byPhone] = await tx
          .select({ total: count() })
          .from(otp)
          .where(and(eq(otp.phone, phone), gte(otp.createdAt, since)));
        const [byIp] = await tx
          .select({ total: count() })
          .from(otp)
          .where(and(eq(otp.requestIp, ip), gte(otp.createdAt, since)));
        if (byPhone.total >= 5 || byIp.total >= 30)
          throw new AuthError(
            429,
            'OTP_RATE_LIMITED',
            '인증번호 요청이 너무 많습니다.',
          );
        // Recover a reservation left by a terminated process. A late provider
        // response cannot activate this superseded reservation.
        await tx
          .update(otp)
          .set({ deliveryStatus: 'INACTIVE' })
          .where(and(eq(otp.phone, phone), eq(otp.deliveryStatus, 'PENDING')));
        const expiresAt = new Date(now.getTime() + 3 * MINUTE);
        const resendAvailableAt = new Date(now.getTime() + MINUTE);
        const [{ id }] = await tx
          .insert(otp)
          .values({
            ...input,
            requestIp: ip,
            createdAt: now,
            codeHash: '',
            deliveryStatus: 'PENDING',
            expiresAt,
            resendAvailableAt,
          })
          .$returningId();
        await tx
          .update(otp)
          .set({ codeHash: otpHash(id, code) })
          .where(eq(otp.id, id));
        return { id, expiresAt, resendAvailableAt };
      },
      { isolationLevel: 'read committed' },
    );

    try {
      if (sendSms) await this.sms.send(phone, code);
    } catch {
      await this.db
        .update(otp)
        .set({ deliveryStatus: 'FAILED' })
        .where(
          and(eq(otp.id, reservation.id), eq(otp.deliveryStatus, 'PENDING')),
        );
      throw smsUnavailable();
    }
    await this.db.transaction(
      async (tx) => {
        await lockOtpScope(tx, 'phone:' + phone);
        const [row] = await tx
          .select()
          .from(otp)
          .where(eq(otp.id, reservation.id))
          .for('update');
        if (
          row.deliveryStatus !== 'PENDING' ||
          row.expiresAt.getTime() <= Date.now()
        )
          throw smsUnavailable();
        await tx
          .update(otp)
          .set({ deliveryStatus: 'INACTIVE' })
          .where(and(eq(otp.phone, phone), eq(otp.deliveryStatus, 'ACTIVE')));
        await tx
          .update(otp)
          .set({ deliveryStatus: 'ACTIVE' })
          .where(eq(otp.id, row.id));
      },
      { isolationLevel: 'read committed' },
    );
    return {
      phoneVerificationId: String(reservation.id),
      expiresAt: reservation.expiresAt.toISOString(),
      resendAvailableAt: reservation.resendAvailableAt.toISOString(),
    };
  }

  async verify(id: number, code: string, apiKey?: string) {
    const result = await this.db.transaction(
      async (tx) => {
        const [row] = await tx
          .select()
          .from(otp)
          .where(eq(otp.id, id))
          .for('update');
        const now = new Date();
        if (
          !row ||
          row.deliveryStatus !== 'ACTIVE' ||
          row.verifiedAt ||
          row.expiresAt <= now ||
          row.attemptCount >= 5
        )
          throw invalidOtp();
        const mode = phoneMode(row.phone, row.role, apiKey);
        if (
          !timingSafeEqual(
            Buffer.from(row.codeHash),
            Buffer.from(otpHash(id, code)),
          )
        ) {
          const attempts = row.attemptCount + 1;
          await tx
            .update(otp)
            .set({ attemptCount: attempts })
            .where(eq(otp.id, id));
          // Return the error so the transaction commits the failed attempt.
          return attempts === 5
            ? invalidOtp()
            : new AuthError(422, 'OTP_INVALID', '인증번호가 맞지 않습니다.');
        }
        await tx.update(otp).set({ verifiedAt: now }).where(eq(otp.id, id));
        const [account] = await tx
          .select()
          .from(member)
          .where(eq(member.phone, row.phone));
        if (mode === 'login' && !account)
          throw new AuthError(
            503,
            'DEV_ACCOUNT_MISSING',
            'Dev 테스트 계정을 확인해 주세요.',
          );
        if (!account || mode === 'preview') {
          const signupToken = token();
          await tx
            .update(otp)
            .set({
              signupTokenHash: digest(signupToken),
              signupExpiresAt: new Date(now.getTime() + 24 * HOUR),
            })
            .where(eq(otp.id, id));
          return { result: 'REGISTRATION_REQUIRED', signupToken };
        }
        if (account.role !== row.role) return roleConflict();
        if (row.authType === 'SIGNUP') return existingAccount();
        const sessionId = await this.sessions.issue(tx, account.id);
        return row.role === 'SENIOR'
          ? { sessionId }
          : { result: 'SIGNED_IN', sessionId };
      },
      { isolationLevel: 'read committed' },
    );
    if (result instanceof AuthError) throw result;
    return result;
  }
}
