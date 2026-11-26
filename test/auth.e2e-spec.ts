import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { SmsService } from '../src/auth/sms.service.js';
import { DRIZZLE, type Database } from '../src/db/database.tokens.js';
import type { MemberRole } from '../src/db/enums.js';
import {
  businessProfile,
  consentEvent,
  member,
  orgStaff,
  phoneVerification,
  seniorProfile,
} from '../src/db/schema.js';

// Run against a migrated, disposable MySQL DB, never an application database.
describe.skipIf(process.env.AUTH_MYSQL_TEST !== '1')(
  '인증과 가입 (MySQL)',
  () => {
    let app: NestExpressApplication;
    let db: Database;
    const codes = new Map<string, string>();
    const sms = vi.fn(async (phone: string, code: string) => {
      codes.set(phone, code);
    });
    const http = () => request(app.getHttpServer());
    const phone = () => '010' + String(randomInt(100_000_000)).padStart(8, '0');
    const consents = { terms: true, privacy: true };
    let clientIp: string;
    beforeEach(() => {
      clientIp = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
    });
    beforeAll(async () => {
      if (process.env.DB_NAME !== 'jobdam_auth_test')
        throw new Error('Use a disposable jobdam_auth_test database');
      vi.stubEnv('AUTH_OTP_KEY', randomBytes(32).toString('hex'));
      vi.stubEnv('AUTH_REPLAY_KEY', randomBytes(32).toString('hex'));
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(SmsService)
        .useValue({ send: sms })
        .compile();
      app = module.createNestApplication<NestExpressApplication>();
      app.set('trust proxy', 'loopback');
      await app.init();
      db = app.get(DRIZZLE);
    });
    afterAll(async () => {
      if (app) await app.close();
      vi.unstubAllEnvs();
    });

    function send(
      number: string,
      role: MemberRole = 'SENIOR',
      authType?: string,
    ) {
      return http()
        .post('/v1/auth/otp-challenges')
        .set('X-Forwarded-For', clientIp)
        .send({ phone: number, role, authType });
    }
    function verify(id: string, code: string) {
      return http()
        .post('/v1/auth/otp-verifications')
        .send({ phoneVerificationId: id, code });
    }
    function register(path: string, proof: string, key: string, body: object) {
      return http()
        .post('/v1/' + path + '/auth/registrations')
        .set('Cookie', '__Host-jobdam_signup=' + proof)
        .set('Idempotency-Key', key)
        .send(body);
    }
    async function allowResend(id: string) {
      await db
        .update(phoneVerification)
        .set({ resendAvailableAt: new Date(Date.now() - 5000) })
        .where(eq(phoneVerification.id, Number(id)));
    }

    it('returns field errors and rejects malformed JSON before dispatch', async () => {
      const invalid = await send(phone(), 'SENIOR', 'LOGIN').expect(422);
      expect(invalid.body.details.fieldErrors[0].field).toBe('authType');
      await send(phone(), 'BUSINESS').expect(422);
      const malformed = await http()
        .post('/v1/auth/otp-challenges')
        .set('Content-Type', 'application/json')
        .send('{')
        .expect(400);
      expect(malformed.body.code).toBe('INVALID_JSON');
      const session = await http()
        .get('/v1/auth/session')
        .expect(401)
        .expect('Cache-Control', 'no-store');
      expect(session.text).toBe('');
      expect(
        (await http().delete('/v1/auth/session').expect(401)).body.code,
      ).toBe('UNAUTHENTICATED');
    });

    it('preserves a valid challenge on delivery failure and invalidates it only after successful resend', async () => {
      const number = phone();
      const [a, b] = await Promise.all([send(number), send(number)]);
      expect([a.status, b.status].sort((x, y) => x - y)).toEqual([201, 429]);
      const accepted = a.status === 201 ? a : b;
      expect(Object.keys(accepted.body).sort()).toEqual([
        'expiresAt',
        'phoneVerificationId',
        'resendAvailableAt',
      ]);
      const id = accepted.body.phoneVerificationId;
      await allowResend(id);
      sms.mockRejectedValueOnce(new Error('provider timeout'));
      await send(number).expect(503);
      expect(
        (await verify(id, codes.get(number)!).expect(200)).body.result,
      ).toBe('REGISTRATION_REQUIRED');
      const next = await send(number).expect(201);
      const oldCode = codes.get(number)!;
      await allowResend(next.body.phoneVerificationId);
      const latest = await send(number).expect(201);
      await verify(next.body.phoneVerificationId, oldCode).expect(410);
      await db
        .update(phoneVerification)
        .set({ expiresAt: new Date(Date.now() - 5000) })
        .where(
          eq(phoneVerification.id, Number(latest.body.phoneVerificationId)),
        );
      await verify(latest.body.phoneVerificationId, codes.get(number)!).expect(
        410,
      );
    });

    it('limits failed sends per phone and across phones sharing an IP', async () => {
      const number = phone();
      for (let i = 0; i < 5; i++) {
        sms.mockRejectedValueOnce(new Error('rejected'));
        await send(number).expect(503);
      }
      expect((await send(number).expect(429)).body.code).toBe(
        'OTP_RATE_LIMITED',
      );
      for (let i = 5; i < 30; i++) {
        sms.mockRejectedValueOnce(new Error('rejected'));
        await send(phone()).expect(503);
      }
      expect((await send(phone()).expect(429)).body.code).toBe(
        'OTP_RATE_LIMITED',
      );
    });

    it('rolls back a partially processed signup and rejects expired proofs', async () => {
      const number = phone();
      const { body: challenge } = await send(number).expect(201);
      const { body: proof } = await verify(
        challenge.phoneVerificationId,
        codes.get(number)!,
      ).expect(200);
      const key = randomUUID();
      const submit = () =>
        register('seniors', proof.signupToken, key, {
          name: '김정민',
          consents,
        });
      const replayKey = process.env.AUTH_REPLAY_KEY;
      try {
        vi.stubEnv('AUTH_REPLAY_KEY', '');
        await submit().expect(503);
        expect(
          await db.select().from(member).where(eq(member.phone, number)),
        ).toHaveLength(0);
        expect(
          await db
            .select()
            .from(seniorProfile)
            .where(eq(seniorProfile.phone, number)),
        ).toHaveLength(0);
      } finally {
        vi.stubEnv('AUTH_REPLAY_KEY', replayKey);
      }
      await submit().expect(201);
      await db
        .update(phoneVerification)
        .set({ signupExpiresAt: new Date(Date.now() - 5000) })
        .where(eq(phoneVerification.id, Number(challenge.phoneVerificationId)));
      await submit().expect(410);
    });

    it('commits failed attempts even when returning an HTTP error', async () => {
      const number = phone();
      const sent = await send(number).expect(201);
      const id = sent.body.phoneVerificationId;
      const wrong = codes.get(number) === '000000' ? '000001' : '000000';
      for (let i = 0; i < 4; i++)
        expect((await verify(id, wrong).expect(422)).body.code).toBe(
          'OTP_INVALID',
        );
      await verify(id, wrong).expect(410);
      await verify(id, codes.get(number)!).expect(410);
    });

    it('links an existing senior, issues one proof and one session, and invalidates replay on logout', async () => {
      const number = phone();
      const [profile] = await db
        .insert(seniorProfile)
        .values({ name: '기존 프로필', phone: number })
        .$returningId();
      const sent = await send(number).expect(201);
      const submit = () =>
        verify(sent.body.phoneVerificationId, codes.get(number)!);
      const answers = await Promise.all([submit(), submit()]);
      expect(answers.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        200, 410,
      ]);
      const { signupToken } = answers.find((r) => r.status === 200)!.body;
      const body = { name: '김정민', consents };
      const key = randomUUID();
      await register('seniors', signupToken, key, {
        ...body,
        consents: { ...consents, terms: false },
      }).expect(422);
      await register('org', signupToken, key, {
        organizationName: '클럽',
        contactName: '담당자',
        consents,
      }).expect(409);
      const signup = () => register('seniors', signupToken, key, body);
      const [first, retry] = await Promise.all([
        signup().expect(201),
        signup().expect(201),
      ]);
      expect(first.body).toEqual({
        sessionId: expect.stringMatching(/^[\w-]{43}$/),
      });
      expect(retry.body).toEqual(first.body);
      await register('seniors', signupToken, key, {
        ...body,
        name: '다른 이름',
      }).expect(409);
      await register('seniors', signupToken, randomUUID(), body).expect(410);
      const [linked] = await db
        .select()
        .from(seniorProfile)
        .where(eq(seniorProfile.phone, number));
      expect(linked.id).toBe(profile.id);
      const events = await db
        .select()
        .from(consentEvent)
        .where(eq(consentEvent.memberId, linked.memberId!));
      expect(events.map((e) => e.version).sort()).toEqual([
        'privacy-v1',
        'terms-v1',
      ]);
      const cookie = '__Host-jobdam_session=' + first.body.sessionId;
      await http()
        .get('/v1/auth/session')
        .set('Cookie', cookie)
        .expect(204)
        .expect('Cache-Control', 'no-store');
      await http().delete('/v1/auth/session').set('Cookie', cookie).expect(204);
      await http()
        .get('/v1/auth/session')
        .set('Cookie', cookie)
        .expect(401)
        .expect('');
      await signup().expect(410);
      await allowResend(sent.body.phoneVerificationId);
      const login = await send(number).expect(201);
      expect(
        (
          await verify(
            login.body.phoneVerificationId,
            codes.get(number)!,
          ).expect(200)
        ).body,
      ).toEqual({ sessionId: expect.any(String) });
    });

    it.each([
      ['ORG_STAFF', 'org'],
      ['BUSINESS', 'business'],
    ] as const)('registers and signs in %s', async (role, path) => {
      const number = phone();
      const signup = await send(number, role, 'LOGIN').expect(201);
      const proof = await verify(
        signup.body.phoneVerificationId,
        codes.get(number)!,
      ).expect(200);
      const affiliation = '테스트' + randomUUID();
      const body = {
        contactName: '담당자',
        [role === 'ORG_STAFF' ? 'organizationName' : 'companyName']:
          affiliation,
        consents: { ...consents, marketing: true },
      };
      const created = await register(
        path,
        proof.body.signupToken,
        randomUUID(),
        body,
      ).expect(201);
      expect(created.body).toEqual({ sessionId: expect.any(String) });
      const [account] = await db
        .select()
        .from(member)
        .where(eq(member.phone, number));
      expect(account.marketingAgreedAt).toBeInstanceOf(Date);
      if (role === 'BUSINESS') {
        const [profile] = await db
          .select()
          .from(businessProfile)
          .where(eq(businessProfile.memberId, account.id));
        expect(profile.approvedAt).toBeNull();
      } else {
        const [staff] = await db
          .select()
          .from(orgStaff)
          .where(eq(orgStaff.memberId, account.id));
        expect(staff.organizationId).toBeGreaterThan(0);
      }
      await allowResend(signup.body.phoneVerificationId);
      const duplicate = await send(number, role, 'SIGNUP').expect(201);
      expect(
        (
          await verify(
            duplicate.body.phoneVerificationId,
            codes.get(number)!,
          ).expect(409)
        ).body.code,
      ).toBe('ACCOUNT_ALREADY_EXISTS');
      await allowResend(duplicate.body.phoneVerificationId);
      const wrongRole = await send(number, 'SENIOR').expect(201);
      expect(
        (
          await verify(
            wrongRole.body.phoneVerificationId,
            codes.get(number)!,
          ).expect(409)
        ).body.code,
      ).toBe('ROLE_CONFLICT');
      await allowResend(wrongRole.body.phoneVerificationId);
      const login = await send(number, role, 'LOGIN').expect(201);
      expect(
        (
          await verify(
            login.body.phoneVerificationId,
            codes.get(number)!,
          ).expect(200)
        ).body,
      ).toEqual({ result: 'SIGNED_IN', sessionId: expect.any(String) });
    });
  },
);
