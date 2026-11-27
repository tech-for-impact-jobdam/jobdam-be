import {
  Body,
  Controller,
  Get,
  Header,
  Inject,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiIncludeEndpoint,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiBody,
  ApiOkResponse,
} from '@nestjs/swagger';
import { AuthError, invalid } from '../auth/auth-error.js';
import {
  authErrorResponse,
  invalidFields,
  invalidJson,
} from '../auth/auth.swagger.js';
import {
  SessionAuthGuard,
  type AuthenticatedRequest,
} from '../auth/session-auth.guard.js';
import { ConsentsService } from './consents.service.js';
import {
  currentResponse,
  updateResponse,
  historyResponse,
  marketingBody,
} from './consents.swagger.js';

function positiveInteger(value: unknown, field: string) {
  if (
    typeof value !== 'string' ||
    !/^[1-9][0-9]*$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  )
    invalid(field);
  return Number(value);
}

@ApiTags('약관·동의')
@Controller('v1')
@UseGuards(SessionAuthGuard)
@ApiCookieAuth()
@authErrorResponse(401, '로그인 세션이 필요합니다.', 'UNAUTHENTICATED')
export class ConsentsController {
  constructor(
    @Inject(ConsentsService) private readonly consents: ConsentsService,
  ) {}

  @Get('seniors/me/consents')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '시니어 본인의 현재 약관 동의 조회' })
  @ApiOkResponse({
    description: '목적별 현재 동의 여부',
    schema: currentResponse,
  })
  @authErrorResponse(403, '시니어 계정만 조회할 수 있습니다.', 'FORBIDDEN')
  current(@Req() req: AuthenticatedRequest) {
    if (req.user.role !== 'SENIOR')
      throw new AuthError(
        403,
        'FORBIDDEN',
        '시니어 계정만 조회할 수 있습니다.',
      );
    return this.consents.current(req.user.memberId);
  }

  @Patch('me/consents')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '본인의 마케팅 동의 저장 또는 철회' })
  @ApiBody({ required: true, schema: marketingBody })
  @ApiOkResponse({
    description:
      '마케팅 동의 여부와 마지막 변경 시각. 가입 후 계속 미동의인 경우 가입 시각입니다.',
    schema: updateResponse,
  })
  @invalidJson
  @invalidFields
  update(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    if (!body || typeof body !== 'object' || Array.isArray(body))
      invalid('body');
    for (const key of Object.keys(body)) if (key !== 'marketing') invalid(key);
    if (!('marketing' in body) || typeof body.marketing !== 'boolean')
      invalid('marketing');
    return this.consents.setMarketing(req.user.memberId, body.marketing);
  }

  @Get('me/consent-events')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '본인의 동의·프로필 공개 이력을 최신순으로 조회' })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
  })
  @ApiQuery({
    name: 'cursor',
    required: false,
    schema: { type: 'string' },
    description: '직전 응답의 nextCursor. 첫 요청에서는 생략합니다.',
  })
  @ApiOkResponse({
    description: '동의·공개 이력과 다음 페이지 커서',
    schema: historyResponse,
  })
  @invalidFields
  events(
    @Req() req: AuthenticatedRequest,
    @Query('limit') rawLimit: unknown,
    @Query('cursor') cursor: unknown,
  ) {
    const limit =
      rawLimit === undefined ? 20 : positiveInteger(rawLimit, 'limit');
    if (limit > 100) invalid('limit');
    return this.consents.events(
      req.user.memberId,
      limit,
      cursor === undefined ? undefined : positiveInteger(cursor, 'cursor'),
    );
  }
}
