import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { MemberRole } from '../db/enums.js';
import {
  challengeInput,
  idempotencyKey,
  readCookie,
  registrationInput,
  verificationInput,
} from './auth-input.js';
import { OtpService } from './otp.service.js';
import { RegistrationService } from './registration.service.js';
import { SessionService } from './session.service.js';

@Controller('v1')
export class AuthController {
  constructor(
    @Inject(OtpService) private readonly otp: OtpService,
    @Inject(RegistrationService)
    private readonly registrations: RegistrationService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  @Post('auth/otp-challenges')
  challenge(@Body() body: unknown, @Req() req: Request) {
    return this.otp.challenge(
      challengeInput(body),
      req.ip ?? req.socket.remoteAddress ?? 'unknown',
    );
  }

  @Post('auth/otp-verifications')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  verify(@Body() body: unknown) {
    const { id, code } = verificationInput(body);
    return this.otp.verify(id, code);
  }

  @Post('seniors/auth/registrations')
  @Header('Cache-Control', 'no-store')
  senior(@Req() req: Request) {
    return this.register('SENIOR', req);
  }

  @Post('org/auth/registrations')
  @Header('Cache-Control', 'no-store')
  org(@Req() req: Request) {
    return this.register('ORG_STAFF', req);
  }

  @Post('business/auth/registrations')
  @Header('Cache-Control', 'no-store')
  business(@Req() req: Request) {
    return this.register('BUSINESS', req);
  }

  private register(role: MemberRole, req: Request) {
    return this.registrations.register(
      role,
      readCookie(req.headers.cookie, '__Host-jobdam_signup'),
      idempotencyKey(req.get('Idempotency-Key')),
      registrationInput(role, req.body),
    );
  }

  @Get('auth/session')
  async session(
    @Headers('cookie') cookie: string | undefined,
    @Res() res: Response,
  ) {
    const account = await this.sessions.current(
      readCookie(cookie, '__Host-jobdam_session'),
    );
    res
      .set('Cache-Control', 'no-store')
      .status(account ? 204 : 401)
      .end();
  }

  @Delete('auth/session')
  @HttpCode(204)
  logout(@Headers('cookie') cookie: string | undefined) {
    return this.sessions.revoke(readCookie(cookie, '__Host-jobdam_session'));
  }
}
