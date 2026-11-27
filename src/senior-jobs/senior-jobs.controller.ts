import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Put,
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
import type { Request } from 'express';
import { readCookie } from '../auth/auth-input.js';
import {
  SessionAuthGuard,
  sessionCookie,
  type AuthenticatedRequest,
} from '../auth/session-auth.guard.js';
import { SessionService } from '../auth/session.service.js';
import { SeniorJobsService } from './senior-jobs.service.js';
import { jobIdParam, seniorFilters } from './senior-jobs.input.js';
import {
  ListDocs,
  DetailDocs,
  RegisterDocs,
  RemoveDocs,
} from './senior-jobs.swagger.js';

@Controller('v1')
@ApiTags('시니어 일자리')
export class SeniorJobsController {
  constructor(
    @Inject(SeniorJobsService) private readonly jobs: SeniorJobsService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  private viewer(req: Request) {
    return this.sessions.current(
      readCookie(req.headers.cookie, sessionCookie),
      req.get('X-Dev-Api-Key'),
    );
  }

  @Get('jobs')
  @Header('Cache-Control', 'private, no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({
    summary: '모집 중 일자리 목록과 본인 관심 조회',
    security: [{}, { cookie: [] }],
  })
  @ListDocs()
  async list(@Req() req: Request, @Query() query: Record<string, unknown>) {
    const filters = seniorFilters(query);
    const profile = await this.jobs.profile(
      await this.viewer(req),
      filters.interestOnly,
    );
    return this.jobs.list(profile, filters);
  }

  @Get('jobs/:jobId')
  @Header('Cache-Control', 'private, no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({
    summary: '공개 일자리의 요구조건·정원·관심 조회',
    security: [{}, { cookie: [] }],
  })
  @DetailDocs()
  async detail(@Req() req: Request, @Param('jobId') jobId: string) {
    return this.jobs.detail(
      await this.jobs.profile(await this.viewer(req), false),
      jobIdParam(jobId),
    );
  }

  @Put('seniors/me/interests/:jobId')
  @UseGuards(SessionAuthGuard)
  @ApiCookieAuth()
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '내 관심 일자리 등록' })
  @RegisterDocs()
  async register(
    @Req() req: AuthenticatedRequest,
    @Param('jobId') jobId: string,
  ) {
    await this.jobs.changeInterest(
      await this.jobs.profile(req.user, true),
      jobIdParam(jobId),
      true,
    );
    return { jobId, interested: true };
  }

  @Delete('seniors/me/interests/:jobId')
  @UseGuards(SessionAuthGuard)
  @ApiCookieAuth()
  @HttpCode(204)
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '내 관심 일자리 해제' })
  @RemoveDocs()
  async remove(
    @Req() req: AuthenticatedRequest,
    @Param('jobId') jobId: string,
  ) {
    await this.jobs.changeInterest(
      await this.jobs.profile(req.user, true),
      jobIdParam(jobId),
      false,
    );
  }
}
