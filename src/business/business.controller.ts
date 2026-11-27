import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiIncludeEndpoint,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  SessionAuthGuard,
  type AuthenticatedRequest,
} from '../auth/session-auth.guard.js';
import { BusinessService } from './business.service.js';
import {
  accountSchema,
  talentSchema,
  listSchema,
  receiptSchema,
  inquirySchema,
  BusinessErrors,
} from './business.swagger.js';

@ApiTags('수요처')
@Controller('v1')
@UseGuards(SessionAuthGuard)
@ApiCookieAuth()
@BusinessErrors(401, 403)
export class BusinessController {
  constructor(
    @Inject(BusinessService) private readonly business: BusinessService,
  ) {}
  @Get('business/me')
  @ApiIncludeEndpoint()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: '수요처 내 계정 조회',
    description:
      '승인 전에도 BUSINESS 회원 본인의 계정과 동의 상태를 조회합니다.',
  })
  @ApiOkResponse({ description: '내 계정', schema: accountSchema })
  me(@Req() req: AuthenticatedRequest) {
    return this.business.me(req.user);
  }

  @Get('public/talents')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({
    summary: '승인된 수요처의 공개 인재 검색',
    description:
      '공개 경력·역량·희망조건만 검색합니다. 검색어 변경 시 커서를 비웁니다.',
  })
  @ApiQuery({
    name: 'q',
    required: false,
    type: String,
    description: '공개 경력·역량·희망조건 검색어',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', default: 20, minimum: 1, maximum: 100 },
  })
  @ApiQuery({
    name: 'cursor',
    required: false,
    type: String,
    description: '직전 페이지의 nextCursor',
  })
  @ApiOkResponse({
    description: '공개 인재 목록과 다음 커서',
    schema: listSchema,
  })
  @BusinessErrors(422)
  list(
    @Req() req: AuthenticatedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.business.list(req.user, query);
  }

  @Get('public/talents/:publicId')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '승인된 수요처의 공개 인재 상세 조회' })
  @ApiParam({ name: 'publicId', description: '목록에서 받은 공개 인재 식별자' })
  @ApiOkResponse({
    description: '현재 공개 중인 인재 프로필',
    schema: talentSchema,
  })
  @BusinessErrors(404)
  detail(@Req() req: AuthenticatedRequest, @Param('publicId') id: string) {
    return this.business.detail(req.user, id);
  }

  @Post('business/inquiries')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({
    summary: '승인된 수요처의 고용 문의 접수',
    description:
      '연락처 이용 동의가 필요합니다. 같은 수요처·키·본문은 최초 접수 결과를 반환합니다.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: '요청 의도별 고유 문자열. 재시도 시 동일하게 전달합니다.',
  })
  @ApiBody({ schema: inquirySchema })
  @ApiCreatedResponse({
    description: '최초 문의 접수 결과',
    schema: receiptSchema,
  })
  @BusinessErrors(404, 409, 422)
  create(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.business.create(req.user, body, key);
  }
}
