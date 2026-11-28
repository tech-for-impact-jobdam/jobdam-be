import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiIncludeEndpoint,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  SessionAuthGuard,
  type AuthenticatedRequest,
} from '../auth/session-auth.guard.js';
import { authErrorResponse } from '../auth/auth.swagger.js';
import { SeniorOffersService } from './senior-offers.service.js';
import {
  DetailDocs,
  ResponseDocs,
  SummaryDocs,
} from './senior-offers.swagger.js';

@Controller('v1/seniors/me')
@ApiTags('시니어 홈·제안')
@UseGuards(SessionAuthGuard)
@ApiCookieAuth()
@authErrorResponse(401, '로그인이 필요합니다.', 'UNAUTHENTICATED')
@authErrorResponse(403, '시니어 계정이 필요합니다.', 'FORBIDDEN')
export class SeniorOffersController {
  constructor(
    @Inject(SeniorOffersService) private readonly offers: SeniorOffersService,
  ) {}
  @Get('summary')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '내 홈 카드와 현재 제안 조회' })
  @SummaryDocs()
  summary(@Req() req: AuthenticatedRequest) {
    return this.offers.summary(req.user);
  }
  @Get('offers/:offerId')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '내게 발송된 제안의 근무조건 조회' })
  @DetailDocs()
  detail(@Req() req: AuthenticatedRequest, @Param('offerId') id: string) {
    return this.offers.detail(req.user, id);
  }
  @Put('offers/:offerId/response')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '내 제안 수락 또는 거절' })
  @ResponseDocs()
  respond(
    @Req() req: AuthenticatedRequest,
    @Param('offerId') id: string,
    @Headers('Idempotency-Key') key: string | undefined,
    @Body() body: unknown,
  ) {
    return this.offers.respond(req.user, id, key, body);
  }
}
