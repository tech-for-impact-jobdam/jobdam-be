import {
  Body,
  Controller,
  Get,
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
  SessionAuthGuard,
  type AuthenticatedRequest,
} from '../auth/session-auth.guard.js';
import { AuthError } from '../auth/auth-error.js';
import { OrgJobsService } from './org-jobs.service.js';
import { listFilters, numericId, readBody } from './org-jobs.input.js';
import {
  ApiJobErrors,
  CreateJobDocs,
  DetailJobDocs,
  ListJobsDocs,
  PatchJobDocs,
} from './org-jobs.swagger.js';
@Controller('v1/org/jobs')
@ApiTags('기관 일자리')
@UseGuards(SessionAuthGuard)
@ApiCookieAuth()
@ApiJobErrors(401, 403)
export class OrgJobsController {
  constructor(@Inject(OrgJobsService) private readonly jobs: OrgJobsService) {}
  @Get()
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '소속 기관 일자리 검색' })
  @ListJobsDocs()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.jobs.list(
      await this.jobs.organization(req.user),
      listFilters(query),
    );
  }
  @Post()
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '일자리와 요구조건 등록' })
  @CreateJobDocs()
  async create(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.jobs.create(
      await this.jobs.organization(req.user),
      readBody(body, 'create'),
    );
  }
  @Get(':jobId')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '소속 기관 일자리 상세 조회' })
  @DetailJobDocs()
  async detail(
    @Req() req: AuthenticatedRequest,
    @Param('jobId') jobId: string,
  ) {
    const org = await this.jobs.organization(req.user);
    if (!/^[1-9]\d*$/.test(jobId) || !Number.isSafeInteger(Number(jobId)))
      throw new AuthError(404, 'NOT_FOUND', '일자리를 찾을 수 없습니다.');
    return this.jobs.detail(org, Number(jobId));
  }
  @Patch(':jobId')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '일자리 수정 및 모집 종료' })
  @PatchJobDocs()
  async patch(
    @Req() req: AuthenticatedRequest,
    @Param('jobId') jobId: string,
    @Body() body: unknown,
  ) {
    return this.jobs.patch(
      await this.jobs.organization(req.user),
      numericId(jobId, 'jobId'),
      readBody(body, 'patch'),
    );
  }
}
