import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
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
  type AuthenticatedRequest,
  SessionAuthGuard,
} from '../auth/session-auth.guard.js';
import { numericId } from '../org-jobs/org-jobs.input.js';
import { OrgDashboardService } from './org-dashboard.service.js';
import { OrgSeniorsService } from './org-seniors.service.js';
import { choice, filters, sections, selection } from './org-seniors.input.js';
import {
  MeDocs,
  DashboardDocs,
  ListDocs,
  DetailDocs,
  ConnectDocs,
  SelectionDocs,
} from './org-seniors.swagger.js';
import { ApiJobErrors } from '../org-jobs/org-jobs.swagger.js';
@ApiTags('기관 계정·인력풀')
@Controller('v1/org')
@ApiCookieAuth()
@UseGuards(SessionAuthGuard)
@ApiJobErrors(401, 403)
export class OrgSeniorsController {
  constructor(
    @Inject(OrgSeniorsService) private readonly seniors: OrgSeniorsService,
    @Inject(OrgDashboardService)
    private readonly dashboardService: OrgDashboardService,
  ) {}
  @Get('me')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '기관 담당자 계정과 현재 동의 조회' })
  @MeDocs()
  async me(@Req() req: AuthenticatedRequest) {
    const s = await this.seniors.staff(req.user);
    return {
      name: s.name ?? '',
      organizationName: s.organizationName,
      consents: {
        terms: !!s.terms,
        privacy: !!s.privacy,
        marketing: !!s.marketing,
      },
    };
  }
  @Get('dashboard')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '소속 클럽 배정·정원·문의와 최근 발송 제안 조회' })
  @DashboardDocs()
  async dashboard(@Req() req: AuthenticatedRequest) {
    const s = await this.seniors.staff(req.user);
    return this.dashboardService.read(s.org, s.organizationName);
  }
  @Get('seniors')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '기관 인력풀 검색 및 필터 조회' })
  @ListDocs()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.seniors.list(
      (await this.seniors.staff(req.user)).org,
      filters(query),
    );
  }
  @Get('seniors/:seniorId')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '소속 시니어 상세 탭 조회' })
  @DetailDocs()
  async detail(
    @Req() req: AuthenticatedRequest,
    @Param('seniorId') id: string,
    @Query('section') section: unknown,
  ) {
    return this.seniors.detail(
      (await this.seniors.staff(req.user)).org,
      numericId(id, 'seniorId'),
      choice(section, sections, 'section'),
    );
  }
  @Post('seniors/connect')
  @HttpCode(HttpStatus.OK)
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '중개기관 시스템 연결 및 시니어 정보 동기화' })
  @ConnectDocs()
  async connect(@Req() req: AuthenticatedRequest) {
    return this.seniors.connect((await this.seniors.staff(req.user)).org);
  }
  @Patch('seniors/:seniorId/selection')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '소속 시니어 신청·자격 상태 변경' })
  @SelectionDocs()
  async patch(
    @Req() req: AuthenticatedRequest,
    @Param('seniorId') id: string,
    @Body() body: unknown,
  ) {
    return this.seniors.patch(
      (await this.seniors.staff(req.user)).org,
      numericId(id, 'seniorId'),
      selection(body),
    );
  }
}
