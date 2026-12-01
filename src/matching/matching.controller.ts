import { Body, Controller, Get, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiIncludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SessionAuthGuard, type AuthenticatedRequest } from '../auth/session-auth.guard.js';
import { id, createRun, listQuery, offer, patchCandidate } from './matching.input.js';
import { MatchingService } from './matching.service.js';

@Controller('v1/org/matching')
@ApiTags('기관 매칭')
@UseGuards(SessionAuthGuard)
@ApiCookieAuth()
export class MatchingController {
  constructor(private readonly matching: MatchingService) {}
  @Get('targets') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 대상 조회' })
  targets(@Req() req: AuthenticatedRequest) { return this.matching.staff(req.user).then((s) => this.matching.targets(s.organizationId)); }
  @Post('runs') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 실행 생성' })
  async create(@Req() req: AuthenticatedRequest, @Body() body: unknown) { const s = await this.matching.staff(req.user); return this.matching.create(s.organizationId, s.id, createRun(body)); }
  @Get('runs') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 실행 목록' })
  async runs(@Req() req: AuthenticatedRequest, @Query() query: Record<string, unknown>) { const s = await this.matching.staff(req.user); return this.matching.runs(s.organizationId, listQuery(query)); }
  @Get('runs/:runId') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 실행 상세' })
  async run(@Req() req: AuthenticatedRequest, @Param('runId') runId: string) { const s = await this.matching.staff(req.user); return this.matching.run(s.organizationId, id(runId, 'runId')); }
  @Get('runs/:runId/candidates') @ApiIncludeEndpoint() @ApiOperation({ summary: '실행 후보 목록' })
  async candidates(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Query() q: Record<string, unknown>) { const s = await this.matching.staff(req.user); return this.matching.candidates(s.organizationId, id(runId, 'runId'), listQuery(q)); }
  @Get('runs/:runId/candidates/:candidateId') @ApiIncludeEndpoint() @ApiOperation({ summary: '실행 후보 상세' })
  async candidate(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Param('candidateId') candidateId: string) { const s = await this.matching.staff(req.user); return this.matching.candidate(s.organizationId, id(runId, 'runId'), id(candidateId, 'candidateId')); }
  @Patch('runs/:runId/candidates/:candidateId') @ApiIncludeEndpoint() @ApiOperation({ summary: '후보 조합 제외 수정' })
  async patch(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Param('candidateId') candidateId: string, @Body() body: unknown) { const s = await this.matching.staff(req.user); return this.matching.patchCandidate(s.organizationId, id(runId, 'runId'), id(candidateId, 'candidateId'), patchCandidate(body)); }
  @Get('runs/:runId/results') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 결과 목록' })
  async results(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Query() q: Record<string, unknown>) { const s = await this.matching.staff(req.user); return this.matching.results(s.organizationId, id(runId, 'runId'), listQuery(q)); }
  @Put('runs/:runId/results/:resultId/confirmation') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 결과 개별 확인' })
  async confirm(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Param('resultId') resultId: string) { const s = await this.matching.staff(req.user); return this.matching.confirm(s.organizationId, id(runId, 'runId'), id(resultId, 'resultId')); }
  @Post('runs/:runId/review') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 결과 검토 완료' })
  async review(@Req() req: AuthenticatedRequest, @Param('runId') runId: string) { const s = await this.matching.staff(req.user); return this.matching.review(s.organizationId, id(runId, 'runId')); }
  @Post('runs/:runId/approval') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 결과 승인' })
  async approve(@Req() req: AuthenticatedRequest, @Param('runId') runId: string) { const s = await this.matching.staff(req.user); return this.matching.approve(s.organizationId, s.id, id(runId, 'runId')); }
  @Post('runs/:runId/offers') @ApiIncludeEndpoint() @ApiOperation({ summary: '시니어 제안 발송' })
  async offers(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Body() body: unknown) { const s = await this.matching.staff(req.user); return this.matching.offers(s.organizationId, id(runId, 'runId'), offer(body)); }
  @Get('runs/:runId/offers') @ApiIncludeEndpoint() @ApiOperation({ summary: '제안 현황 조회' })
  async offerList(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Query() q: Record<string, unknown>) { const s = await this.matching.staff(req.user); return this.matching.offerList(s.organizationId, id(runId, 'runId'), listQuery(q)); }
}
