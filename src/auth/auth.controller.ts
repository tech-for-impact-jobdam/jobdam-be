import {
  Body,
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import {
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiIncludeEndpoint,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  authErrorResponse,
  challengeBody,
  challengeResponse,
  invalidFields,
  invalidJson,
  registrationDocs,
  verificationBody,
  verificationResponse,
} from './auth.swagger.js';
import type { MemberRole } from '../db/enums.js';
import {
  challengeInput,
  idempotencyKey,
  readCookie,
  registrationInput,
  verificationInput,
} from './auth-input.js';
import { isDeveloperRequest } from './dev-test-phones.js';
import { OtpService } from './otp.service.js';
import { RegistrationService } from './registration.service.js';
import { SessionService } from './session.service.js';
import { UnauthenticatedError } from './auth-error.js';
import {
  SessionAuthGuard,
  sessionCookie,
  type AuthenticatedRequest,
} from './session-auth.guard.js';

const signupCookie = '__Host-jobdam_signup';
const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/',
};

function setDeveloperAuthCookie(
  apiKey: string | undefined,
  res: Response,
  tokens: { signupToken: string } | { sessionId: string },
) {
  if (!isDeveloperRequest(apiKey)) return;
  if ('signupToken' in tokens) {
    res.clearCookie(sessionCookie, cookieOptions);
    res.cookie(signupCookie, tokens.signupToken, {
      ...cookieOptions,
      maxAge: 24 * 60 * 60 * 1000,
    });
  } else {
    res.clearCookie(signupCookie, cookieOptions);
    res.cookie(sessionCookie, tokens.sessionId, cookieOptions);
  }
}

// GET /auth/session reports an invalid session with an empty 401 response.
@Catch(UnauthenticatedError)
class SessionStatusFilter implements ExceptionFilter<UnauthenticatedError> {
  catch(_error: UnauthenticatedError, host: ArgumentsHost) {
    host
      .switchToHttp()
      .getResponse<Response>()
      .set('Cache-Control', 'no-store')
      .status(401)
      .end();
  }
}

@Controller('v1')
@ApiTags('인증')
export class AuthController {
  constructor(
    @Inject(OtpService) private readonly otp: OtpService,
    @Inject(RegistrationService)
    private readonly registrations: RegistrationService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  @Post('auth/otp-challenges')
  @ApiIncludeEndpoint()
  @ApiOperation({
    summary: '휴대전화 인증번호 요청',
    description:
      '시니어는 authType을 생략합니다. 기관·수요처는 LOGIN 또는 SIGNUP을 보냅니다. 010 번호는 실제 문자를 발송합니다. 역할별 000 테스트 번호는 로컬 BE 또는 유효한 dev 키로 호출한 공용 dev에서만 사용할 수 있습니다. 발급 ID를 다음 번호 확인 요청에 사용하세요.',
  })
  @challengeBody
  @ApiCreatedResponse({
    description:
      '인증 요청 생성. 코드는 3분 동안 유효하고 1분 후 재발송할 수 있습니다.',
    schema: challengeResponse,
  })
  @invalidJson
  @invalidFields
  @authErrorResponse(
    429,
    '재발송 대기 또는 시간당 번호별 5건·IP별 30건 제한',
    'OTP_RESEND_TOO_SOON',
    'OTP_RATE_LIMITED',
  )
  @authErrorResponse(
    503,
    '인증 서비스 준비 또는 문자 발송 실패',
    'AUTH_UNAVAILABLE',
    'SMS_DELIVERY_UNAVAILABLE',
  )
  challenge(@Body() body: unknown, @Req() req: Request) {
    return this.otp.challenge(
      challengeInput(body),
      req.ip ?? req.socket.remoteAddress ?? 'unknown',
      req.get('X-Dev-Api-Key'),
    );
  }

  @Post('auth/otp-verifications')
  @ApiIncludeEndpoint()
  @ApiOperation({
    summary: '인증번호 확인 및 로그인·가입 분기',
    description:
      '방금 받은 ID와 실제 6자리 코드를 입력하세요. 기존 시니어는 sessionId만, 기관·수요처는 SIGNED_IN과 sessionId를 받습니다. 미가입자는 LOGIN으로 시작했어도 가입에 쓸 signupToken(24시간)을 받습니다. 로컬 또는 유효한 개발자 키로 호출한 공용 dev에서는 응답 본문의 토큰을 브라우저 쿠키로도 설정하므로 Swagger에서 이어서 가입 또는 세션 확인을 실행할 수 있습니다.',
  })
  @verificationBody
  @ApiOkResponse({
    description: '역할과 가입 상태에 따른 인증 결과',
    schema: verificationResponse,
  })
  @invalidJson
  @authErrorResponse(
    409,
    '다른 역할로 등록된 번호 또는 가입 화면에서 기존 계정 확인',
    'ROLE_CONFLICT',
    'ACCOUNT_ALREADY_EXISTS',
  )
  @authErrorResponse(
    410,
    '인증 요청 만료·무효·이미 확인됨 또는 코드 5회 오입력',
    'OTP_INVALIDATED',
  )
  @authErrorResponse(
    422,
    '입력 형식 오류 또는 코드 불일치',
    'VALIDATION_FAILED',
    'OTP_INVALID',
  )
  @authErrorResponse(
    503,
    '인증 서비스 설정 또는 개발용 로그인 계정 누락',
    'AUTH_UNAVAILABLE',
    'DEV_ACCOUNT_MISSING',
  )
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async verify(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { id, code } = verificationInput(body);
    const apiKey = req.get('X-Dev-Api-Key');
    const tokens = await this.otp.verify(id, code, apiKey);
    setDeveloperAuthCookie(apiKey, res, tokens);
    return tokens;
  }

  @Post('seniors/auth/registrations')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '시니어 가입 완료' })
  @registrationDocs('SENIOR')
  @Header('Cache-Control', 'no-store')
  senior(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.register('SENIOR', req, res);
  }

  @Post('org/auth/registrations')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '중개기관 담당자 가입 완료' })
  @registrationDocs('ORG_STAFF')
  @Header('Cache-Control', 'no-store')
  org(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.register('ORG_STAFF', req, res);
  }

  @Post('business/auth/registrations')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '민간 수요처 담당자 가입 완료' })
  @registrationDocs('BUSINESS')
  @Header('Cache-Control', 'no-store')
  business(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.register('BUSINESS', req, res);
  }

  private async register(role: MemberRole, req: Request, res: Response) {
    const apiKey = req.get('X-Dev-Api-Key');
    const tokens = await this.registrations.register(
      role,
      readCookie(req.headers.cookie, signupCookie),
      idempotencyKey(req.get('Idempotency-Key')),
      registrationInput(role, req.body),
      apiKey,
    );
    setDeveloperAuthCookie(apiKey, res, tokens);
    return tokens;
  }

  @Get('auth/session')
  @UseGuards(SessionAuthGuard)
  @UseFilters(SessionStatusFilter)
  @ApiIncludeEndpoint()
  @ApiCookieAuth()
  @ApiOperation({ summary: '로그인 세션 확인' })
  @ApiNoContentResponse({ description: '유효한 세션. 응답 본문이 없습니다.' })
  @ApiUnauthorizedResponse({
    description:
      '세션 쿠키가 없거나 유효하지 않습니다. BE 응답 본문이 없습니다.',
  })
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  session(): void {}

  @Delete('auth/session')
  @UseGuards(SessionAuthGuard)
  @ApiIncludeEndpoint()
  @ApiCookieAuth()
  @ApiOperation({ summary: '로그아웃' })
  @ApiNoContentResponse({
    description: '세션을 폐기했습니다. 응답 본문이 없습니다.',
  })
  @authErrorResponse(
    401,
    '세션 쿠키가 없거나 이미 폐기됐습니다.',
    'UNAUTHENTICATED',
  )
  @HttpCode(204)
  async logout(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const apiKey = req.get('X-Dev-Api-Key');
    await this.sessions.revokeForMember(
      readCookie(req.headers.cookie, sessionCookie),
      req.user.memberId,
    );
    if (isDeveloperRequest(apiKey))
      res.clearCookie(sessionCookie, cookieOptions);
  }
}
