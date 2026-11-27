import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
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
import {
  SessionAuthGuard,
  type AuthenticatedRequest,
} from '../auth/session-auth.guard.js';
import { inquiryId, memoInput, targetInput } from './org-inquiries.input.js';
import { OrgInquiriesService } from './org-inquiries.service.js';
import {
  ListDocs,
  DetailDocs,
  MemoDocs,
  ReadDocs,
  TransitionDocs,
  InquiryErrors,
} from './org-inquiries.swagger.js';

@Controller('v1/org/inquiries')
@ApiTags('기관 문의')
@UseGuards(SessionAuthGuard)
@ApiCookieAuth()
@InquiryErrors(401, 403)
export class OrgInquiriesController {
  constructor(
    @Inject(OrgInquiriesService)
    private readonly inquiries: OrgInquiriesService,
  ) {}
  @Get()
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '기관 문의 목록과 상태별 건수 조회' })
  @ListDocs()
  @InquiryErrors(422)
  async list(
    @Req() req: AuthenticatedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    const staff = await this.inquiries.staff(req.user);
    return this.inquiries.list(staff.organizationId, query);
  }
  @Get(':inquiryId')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '기관 문의 상세 조회' })
  @DetailDocs()
  @InquiryErrors(404)
  async detail(
    @Req() req: AuthenticatedRequest,
    @Param('inquiryId') id: string,
  ) {
    const staff = await this.inquiries.staff(req.user);
    return this.inquiries.detail(staff.organizationId, inquiryId(id));
  }
  @Patch(':inquiryId')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '상담 메모 수정·삭제' })
  @MemoDocs()
  @InquiryErrors(404, 422)
  async memo(
    @Req() req: AuthenticatedRequest,
    @Param('inquiryId') id: string,
    @Body() body: unknown,
  ) {
    const staff = await this.inquiries.staff(req.user);
    return this.inquiries.memo(
      staff.organizationId,
      inquiryId(id),
      memoInput(body),
    );
  }
  @Put(':inquiryId/read')
  @HttpCode(204)
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '문의 최초 읽음 기록' })
  @ReadDocs()
  @InquiryErrors(404)
  async read(@Req() req: AuthenticatedRequest, @Param('inquiryId') id: string) {
    const staff = await this.inquiries.staff(req.user);
    await this.inquiries.markRead(staff, inquiryId(id));
  }
  @Post(':inquiryId/transitions')
  @HttpCode(200)
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '기관 문의 상태 전환' })
  @TransitionDocs()
  @InquiryErrors(404, 409, 422)
  async transition(
    @Req() req: AuthenticatedRequest,
    @Param('inquiryId') id: string,
    @Body() body: unknown,
  ) {
    const staff = await this.inquiries.staff(req.user);
    return this.inquiries.transition(
      staff.organizationId,
      inquiryId(id),
      targetInput(body),
    );
  }
}
