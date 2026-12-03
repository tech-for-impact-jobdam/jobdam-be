import { Body, Controller, Get, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiIncludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SessionAuthGuard, type AuthenticatedRequest } from '../auth/session-auth.guard.js';
import { id, createRun, listQuery, offer, patchCandidate, targetsQuery } from './matching.input.js';
import { MatchingService } from './matching.service.js';
import { MatchingMockService } from './matching.mock.js';
import {
  ApprovalDocs, CandidateDocs, CandidatesDocs, ConfirmationDocs,
  CreateRunDocs, OfferListDocs, OffersDocs, PatchCandidateDocs,
  ResultDocs, ResultsDocs, ReviewDocs, RunDocs, RunsDocs, TargetsDocs,
} from './matching.swagger.js';

@Controller('v1/org/matching')
@ApiTags('기관 매칭')
@UseGuards(SessionAuthGuard)
@ApiCookieAuth()
export class MatchingController {
  constructor(private readonly matching: MatchingService, private readonly mock: MatchingMockService) {}
  private get temporaryMock() { return process.env.MATCHING_API_MODE !== 'db'; }
  @Get('targets') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 대상 조회' }) @TargetsDocs()
  async targets(@Req() req: AuthenticatedRequest, @Query() query: Record<string, unknown>): Promise<unknown> { const s = await this.matching.staff(req.user); const parsed = targetsQuery(query); return this.temporaryMock ? this.mock.targets() : this.matching.targets(s.organizationId, parsed.recruitmentId); }
  @Post('runs') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 실행 생성' }) @CreateRunDocs()
  async create(@Req() req: AuthenticatedRequest, @Body() body: unknown) { const s = await this.matching.staff(req.user); const input = createRun(body); return this.temporaryMock ? this.mock.create(s.organizationId, input) : this.matching.create(s.organizationId, s.id, input); }
  @Get('runs') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 실행 목록' }) @RunsDocs()
  async runs(@Req() req: AuthenticatedRequest, @Query() query: Record<string, unknown>) { const s = await this.matching.staff(req.user); const parsed = listQuery(query); return this.temporaryMock ? this.mock.runsList(parsed) : this.matching.runs(s.organizationId, parsed); }
  @Get('runs/:runId') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 실행 상세' }) @RunDocs()
  async run(@Req() req: AuthenticatedRequest, @Param('runId') runId: string) { const s = await this.matching.staff(req.user); const parsed = id(runId, 'runId'); return this.temporaryMock ? this.mock.run(parsed) : this.matching.run(s.organizationId, parsed); }
  @Get('runs/:runId/candidates') @ApiIncludeEndpoint() @ApiOperation({ summary: '실행 후보 목록' }) @CandidatesDocs()
  async candidates(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Query() q: Record<string, unknown>) { const s = await this.matching.staff(req.user); const parsed = id(runId, 'runId'); const query = listQuery(q); return this.temporaryMock ? this.mock.candidatesList(parsed, query) : this.matching.candidates(s.organizationId, parsed, query); }
  @Get('runs/:runId/candidates/:candidateId') @ApiIncludeEndpoint() @ApiOperation({ summary: '실행 후보 상세' }) @CandidateDocs()
  async candidate(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Param('candidateId') candidateId: string) { const s = await this.matching.staff(req.user); const r = id(runId, 'runId'); const c = id(candidateId, 'candidateId'); return this.temporaryMock ? this.mock.candidate(r, c) : this.matching.candidate(s.organizationId, r, c); }
  @Patch('runs/:runId/candidates/:candidateId') @ApiIncludeEndpoint() @ApiOperation({ summary: '후보 조합 제외 수정' }) @PatchCandidateDocs()
  async patch(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Param('candidateId') candidateId: string, @Body() body: unknown) { const s = await this.matching.staff(req.user); const r = id(runId, 'runId'); const c = id(candidateId, 'candidateId'); const input = patchCandidate(body); return this.temporaryMock ? this.mock.patchCandidate(r, c, input) : this.matching.patchCandidate(s.organizationId, r, c, input); }
  @Get('runs/:runId/results') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 결과 목록' }) @ResultsDocs()
  async results(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Query() q: Record<string, unknown>) { const s = await this.matching.staff(req.user); const r = id(runId, 'runId'); const query = listQuery(q); return this.temporaryMock ? this.mock.resultsList(r, query) : this.matching.results(s.organizationId, r, query); }
  @Get('runs/:runId/results/:resultId') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 결과 상세' }) @ResultDocs()
  async result(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Param('resultId') resultId: string) { const s = await this.matching.staff(req.user); const r = id(runId, 'runId'); const result = id(resultId, 'resultId'); return this.temporaryMock ? this.mock.result(r, result) : this.matching.result(s.organizationId, r, result); }
  @Put('runs/:runId/results/:resultId/confirmation') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 결과 개별 확인' }) @ConfirmationDocs()
  async confirm(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Param('resultId') resultId: string) { const s = await this.matching.staff(req.user); const r = id(runId, 'runId'); const result = id(resultId, 'resultId'); return this.temporaryMock ? this.mock.confirm(r, result) : this.matching.confirm(s.organizationId, r, result); }
  @Post('runs/:runId/review') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 결과 검토 완료' }) @ReviewDocs()
  async review(@Req() req: AuthenticatedRequest, @Param('runId') runId: string) { const s = await this.matching.staff(req.user); const r = id(runId, 'runId'); return this.temporaryMock ? this.mock.review(r) : this.matching.review(s.organizationId, r); }
  @Post('runs/:runId/approval') @ApiIncludeEndpoint() @ApiOperation({ summary: '매칭 결과 승인' }) @ApprovalDocs()
  async approve(@Req() req: AuthenticatedRequest, @Param('runId') runId: string) { const s = await this.matching.staff(req.user); const r = id(runId, 'runId'); return this.temporaryMock ? this.mock.approve(r) : this.matching.approve(s.organizationId, s.id, r); }
  @Post('runs/:runId/offers') @ApiIncludeEndpoint() @ApiOperation({ summary: '시니어 제안 발송' }) @OffersDocs()
  async offers(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Body() body: unknown) { const s = await this.matching.staff(req.user); const r = id(runId, 'runId'); const input = offer(body); return this.temporaryMock ? this.mock.sendOffers(r, input) : this.matching.offers(s.organizationId, r, input); }
  @Get('runs/:runId/offers') @ApiIncludeEndpoint() @ApiOperation({ summary: '제안 현황 조회' }) @OfferListDocs()
  async offerList(@Req() req: AuthenticatedRequest, @Param('runId') runId: string, @Query() q: Record<string, unknown>) { const s = await this.matching.staff(req.user); const r = id(runId, 'runId'); return this.temporaryMock ? this.mock.offerList(r, listQuery(q)) : this.matching.offerList(s.organizationId, r, listQuery(q)); }
}
