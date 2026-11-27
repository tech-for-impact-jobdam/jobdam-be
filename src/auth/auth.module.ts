import {
  ArgumentsHost,
  Catch,
  HttpException,
  Inject,
  Module,
} from '@nestjs/common';
import { APP_FILTER, BaseExceptionFilter, HttpAdapterHost } from '@nestjs/core';
import type { Request, Response } from 'express';
import { AuthController } from './auth.controller.js';
import { AuthError } from './auth-error.js';
import { OtpService } from './otp.service.js';
import { RegistrationService } from './registration.service.js';
import { SessionService } from './session.service.js';
import { SessionAuthGuard } from './session-auth.guard.js';
import { SmsService } from './sms.service.js';

// JSON parser errors occur before Nest dispatches to a controller.
@Catch()
class ApiExceptionFilter extends BaseExceptionFilter {
  constructor(@Inject(HttpAdapterHost) adapter: HttpAdapterHost) {
    super(adapter.httpAdapter);
  }

  override catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    if (!http.getRequest<Request>().originalUrl.startsWith('/v1/'))
      return super.catch(error, host);
    const status = error instanceof HttpException ? error.getStatus() : 500;
    let body;
    if (error instanceof AuthError) body = error.getResponse();
    else if (status === 400)
      body = new AuthError(
        400,
        'INVALID_JSON',
        '요청 본문의 JSON 형식을 확인해 주세요.',
      ).getResponse();
    else
      body = new AuthError(
        status,
        'REQUEST_FAILED',
        '요청을 처리할 수 없습니다.',
      ).getResponse();
    http
      .getResponse<Response>()
      .set('Cache-Control', 'no-store')
      .status(status)
      .json(body);
  }
}

@Module({
  controllers: [AuthController],
  providers: [
    OtpService,
    SmsService,
    SessionService,
    SessionAuthGuard,
    RegistrationService,
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
  exports: [SessionService, SessionAuthGuard],
})
export class AuthModule {}
