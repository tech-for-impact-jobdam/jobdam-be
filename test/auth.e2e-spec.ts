import type { NestExpressApplication } from '@nestjs/platform-express';
import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AuthModule } from '../src/auth/auth.module.js';
import {
  SessionAuthGuard,
  type AuthenticatedRequest,
} from '../src/auth/session-auth.guard.js';
import { Test } from '@nestjs/testing';
import type { ResponseObject, SchemaObject } from '@nestjs/swagger';
import { createApiDocument } from '../src/swagger.js';
import { eq, like } from 'drizzle-orm';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { SmsService } from '../src/auth/sms.service.js';
import { DRIZZLE, type Database } from '../src/db/database.tokens.js';
import type { MemberRole } from '../src/db/enums.js';
import { seedDevAccounts } from '../src/db/seed-dev-accounts.js';
import { digest } from '../src/auth/tokens.js';
import {
  businessProfile,
  consentEvent,
  member,
  orgStaff,
  phoneVerification,
  seniorProfile,
} from '../src/db/schema.js';

// Exercise the guard from a consuming module as well as the auth controller.
@Controller('v1/test-member')
@UseGuards(SessionAuthGuard)
class GuardedMemberController {
  @Get()
  member(@Req() req: AuthenticatedRequest) {
    return req.user;
  }
}

// Run against a migrated, disposable MySQL DB, never an application database.
describe.skipIf(process.env.AUTH_MYSQL_TEST !== '1')(
  '인증과 가입 (MySQL)',
  () => {
    let app: NestExpressApplication;
    let db: Database;
    let paths: ReturnType<typeof createApiDocument>['paths'];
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
      const module = await Test.createTestingModule({
        imports: [AppModule, AuthModule],
        controllers: [GuardedMemberController],
      })
        .overrideProvider(SmsService)
        .useValue({ send: sms })
        .compile();
      app = module.createNestApplication<NestExpressApplication>();
      app.set('trust proxy', 'loopback');
      await app.init();
      paths = createApiDocument(app).paths;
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
    function expectDocumentedPost(path: string, response: request.Response) {
      const documented = paths[path]?.post?.responses[
        response.status
      ] as ResponseObject;
      const schema = documented.content?.['application/json']
        ?.schema as SchemaObject;
      const alternatives = (schema.oneOf ?? [schema]) as SchemaObject[];
      const matches = alternatives.filter((variant) => {
        const fields = Object.entries(variant.properties ?? {});
        return (
          fields.length === Object.keys(response.body).length &&
          fields.every(
            ([key, property]) =>
              'type' in property &&
              typeof response.body[key] === property.type &&
              (!property.enum || property.enum.includes(response.body[key])) &&
              (!property.pattern ||
                new RegExp(property.pattern).test(response.body[key])),
          )
        );
      });
      expect(matches).toHaveLength(1);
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

    it('prepares Dev accounts once and always previews signup without persisting it', async () => {
      const previous = process.env.JOBDAM_DEPLOY_ENV;
      vi.stubEnv('JOBDAM_DEPLOY_ENV', 'dev');
      const apiKey = randomBytes(32).toString('hex');
      const previousDigest = process.env.DEV_API_KEY_SHA256;
      vi.stubEnv('DEV_API_KEY_SHA256', digest(apiKey));
      const smsCalls = sms.mock.calls.length;
      try {
        await seedDevAccounts(db);
        expect(await seedDevAccounts(db)).toBe(0);
        const accounts = await db
          .select()
          .from(member)
          .where(like(member.phone, '0000000%'));
        expect(accounts).toHaveLength(30);
        await send('000-0000-1003').expect(422);
        await send('000-0000-1003')
          .set('X-Dev-Api-Key', 'incorrect')
          .expect(422);
        await send('000-0000-2003', 'SENIOR')
          .set('X-Dev-Api-Key', apiKey)
          .expect(422);
        for (const [index, [role, path]] of (
          [
            ['SENIOR', 'seniors'],
            ['ORG_STAFF', 'org'],
            ['BUSINESS', 'business'],
          ] as const
        ).entries()) {
          expect(accounts.filter((a) => a.role === role)).toHaveLength(10);
          const prefix = `0000000${index + 1}`;
          const login = await send(
            prefix + '003',
            role,
            role === 'SENIOR' ? undefined : 'LOGIN',
          )
            .set('X-Dev-Api-Key', apiKey)
            .expect(201);
          expectDocumentedPost('/v1/auth/otp-challenges', login);
          await verify(login.body.phoneVerificationId, '020718').expect(422);
          await verify(login.body.phoneVerificationId, '000000')
            .set('X-Dev-Api-Key', apiKey)
            .expect(422);
          const session = await verify(login.body.phoneVerificationId, '020718')
            .set('X-Dev-Api-Key', apiKey)
            .expect(200);
          expectDocumentedPost('/v1/auth/otp-verifications', session);
          const cookie = '__Host-jobdam_session=' + session.body.sessionId;
          const account = accounts.find(
            (item) => item.phone === prefix + '003',
          )!;
          await http()
            .get('/v1/test-member')
            .set('Cookie', cookie)
            .set('X-Dev-Api-Key', apiKey)
            .expect(200, { memberId: account.id, role });
          await http().get('/v1/test-member').set('Cookie', cookie).expect(401);
          await http()
            .get('/v1/test-member')
            .set('Cookie', cookie + '; ' + cookie)
            .set('X-Dev-Api-Key', apiKey)
            .expect(401);
          await http()
            .get('/v1/auth/session')
            .set('Cookie', cookie)
            .expect(401);
          await http()
            .delete('/v1/auth/session')
            .set('Cookie', cookie)
            .expect(401);
          await http()
            .get('/v1/auth/session')
            .set('Cookie', cookie)
            .set('X-Dev-Api-Key', apiKey)
            .expect(204);
          await http()
            .delete('/v1/auth/session')
            .set('Cookie', cookie)
            .set('X-Dev-Api-Key', apiKey)
            .expect(204);

          const number = prefix + '103';
          const preview = await send(
            number,
            role,
            role === 'SENIOR' ? undefined : 'SIGNUP',
          )
            .set('X-Dev-Api-Key', apiKey)
            .expect(201);
          const proof = await verify(preview.body.phoneVerificationId, '020718')
            .set('X-Dev-Api-Key', apiKey)
            .expect(200);
          expect(proof.body.result).toBe('REGISTRATION_REQUIRED');
          expectDocumentedPost('/v1/auth/otp-verifications', proof);
          const input =
            role === 'SENIOR'
              ? { name: '테스트', consents }
              : {
                  [role === 'ORG_STAFF' ? 'organizationName' : 'companyName']:
                    '테스트',
                  contactName: '담당자',
                  consents,
                };
          await register(path, proof.body.signupToken, randomUUID(), {}).expect(
            422,
          );
          const requestKey = randomUUID();
          await register(
            path,
            proof.body.signupToken,
            requestKey,
            input,
          ).expect(422);
          for (let attempt = 0; attempt < 2; attempt++) {
            const response = await register(
              path,
              proof.body.signupToken,
              requestKey,
              input,
            )
              .set('X-Dev-Api-Key', apiKey)
              .expect(409);
            expect(response.body.code).toBe('DEV_SIGNUP_PREVIEW');
            expectDocumentedPost(
              '/v1/' + path + '/auth/registrations',
              response,
            );
            expect(response.body.sessionId).toBeUndefined();
          }
          expect(
            await db.select().from(member).where(eq(member.phone, number)),
          ).toHaveLength(0);
        }
        expect(sms.mock.calls.length).toBe(smsCalls);
        const realPhone = phone();
        const challenge = await send(realPhone).expect(201);
        const smsCode = codes.get(realPhone)!;
        expect(smsCode).toMatch(/^\d{6}$/);
        const proof = await verify(
          challenge.body.phoneVerificationId,
          smsCode,
        ).expect(200);
        const realSession = await register(
          'seniors',
          proof.body.signupToken,
          randomUUID(),
          { name: '테스트', consents },
        ).expect(201);
        expect(proof.headers['set-cookie']).toBeUndefined();
        expect(realSession.headers['set-cookie']).toBeUndefined();
        await http()
          .get('/v1/auth/session')
          .set('Cookie', '__Host-jobdam_session=' + realSession.body.sessionId)
          .expect(204);
      } finally {
        vi.stubEnv('JOBDAM_DEPLOY_ENV', previous);
        vi.stubEnv('DEV_API_KEY_SHA256', previousDigest);
      }
    });

    it.each(['local', 'dev'])(
      'returns body tokens and sets host-only cookies in %s Swagger',
      async (stage) => {
        const previous = process.env.JOBDAM_DEPLOY_ENV;
        const previousDigest = process.env.DEV_API_KEY_SHA256;
        const apiKey = randomBytes(32).toString('hex');
        const headers: Record<string, string> =
          stage === 'dev' ? { 'X-Dev-Api-Key': apiKey } : {};
        vi.stubEnv('DEV_API_KEY_SHA256', digest(apiKey));
        vi.stubEnv('JOBDAM_DEPLOY_ENV', stage);
        try {
          const number = phone();
          const challenge = await send(number).set(headers).expect(201);
          const proof = await verify(
            challenge.body.phoneVerificationId,
            codes.get(number)!,
          )
            .set(headers)
            .expect(200);
          function responseCookie(response: request.Response, name: string) {
            const headers = response.get('Set-Cookie') ?? [];
            const header = headers.find((value: string) =>
              value.startsWith(name + '='),
            );
            if (!header) throw new Error('Missing Set-Cookie for ' + name);
            for (const attribute of [
              'Path=/',
              'HttpOnly',
              'Secure',
              'SameSite=Lax',
            ])
              expect(header.split('; ')).toContain(attribute);
            expect(header).not.toMatch(/; Domain=/i);
            return header.split(';')[0];
          }
          const signup = responseCookie(proof, '__Host-jobdam_signup');
          expect(signup).toBe('__Host-jobdam_signup=' + proof.body.signupToken);
          const registration = await http()
            .post('/v1/seniors/auth/registrations')
            .set('Cookie', signup)
            .set('Idempotency-Key', randomUUID())
            .send({ name: '테스트', consents })
            .set(headers)
            .expect(201);
          expect(responseCookie(registration, '__Host-jobdam_signup')).toBe(
            '__Host-jobdam_signup=',
          );
          const session = responseCookie(registration, '__Host-jobdam_session');
          expect(session).toBe(
            '__Host-jobdam_session=' + registration.body.sessionId,
          );
          await http()
            .get('/v1/auth/session')
            .set('Cookie', session)
            .set(headers)
            .expect(204);
          const logout = await http()
            .delete('/v1/auth/session')
            .set('Cookie', session)
            .set(headers)
            .expect(204);
          expect(responseCookie(logout, '__Host-jobdam_session')).toBe(
            '__Host-jobdam_session=',
          );
          await http()
            .get('/v1/auth/session')
            .set('Cookie', session)
            .set(headers)
            .expect(401);
          await allowResend(challenge.body.phoneVerificationId);
          const next = await send(number).set(headers).expect(201);
          const login = await verify(
            next.body.phoneVerificationId,
            codes.get(number)!,
          )
            .set(headers)
            .expect(200);
          expect(responseCookie(login, '__Host-jobdam_session')).toBe(
            '__Host-jobdam_session=' + login.body.sessionId,
          );
        } finally {
          vi.stubEnv('JOBDAM_DEPLOY_ENV', previous);
          vi.stubEnv('DEV_API_KEY_SHA256', previousDigest);
        }
      },
    );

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
      expectDocumentedPost('/v1/seniors/auth/registrations', first);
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
      await http()
        .delete('/v1/auth/session')
        .set('Cookie', cookie)
        .expect(204)
        .expect('');
      for (const method of ['get', 'delete'] as const) {
        const operation = paths['/v1/auth/session'][method]!;
        expect(operation.security).toEqual([{ cookie: [] }]);
        expect(operation.responses['204']).toBeDefined();
        expect(operation.responses['204']).not.toHaveProperty('content');
      }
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
      expectDocumentedPost('/v1/' + path + '/auth/registrations', created);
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
