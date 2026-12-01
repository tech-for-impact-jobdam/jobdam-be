import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiConsumes,
  ApiCookieAuth,
  ApiIncludeEndpoint,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  SessionAuthGuard,
  type AuthenticatedRequest,
} from '../auth/session-auth.guard.js';
import {
  evidenceFileKey,
  experienceId,
  readEvidenceUpload,
  readAnswers,
  readBasicInfo,
  readConsents,
  readExperiencesCreate,
  readExtractRequest,
  readFollowUpRequest,
  readInterview,
  readRegions,
  readTranscribeRequest,
  readTypeFilter,
} from './senior-profile.input.js';
import {
  AudioUploadInterceptor,
  EvidenceUploadInterceptor,
} from './upload.interceptor.js';
import { SeniorProfileService } from './senior-profile.service.js';
import {
  AnswersDocs,
  BasicInfoDocs,
  ConsentsDocs,
  EvidenceFileDocs,
  EvidenceOcrDocs,
  EvidenceUploadDocs,
  ExperienceCreateDocs,
  ExperienceListDocs,
  ExperienceRemoveDocs,
  ExperienceUpdateDocs,
  ExtractDocs,
  FollowUpDocs,
  InterviewCreateDocs,
  InterviewStateDocs,
  ProfileDocs,
  QuestionsDocs,
  RegionsDocs,
  TranscribeDocs,
  WorkRegionDocs,
} from './senior-profile.swagger.js';

@Controller('v1')
@ApiTags('시니어 프로필 입력')
@UseGuards(SessionAuthGuard)
@ApiCookieAuth()
export class SeniorProfileController {
  constructor(
    @Inject(SeniorProfileService)
    private readonly profiles: SeniorProfileService,
  ) {}

  @Get('profile-questions')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '프로필 질문·항목·보기 정의 조회' })
  @QuestionsDocs()
  questions(@Req() req: AuthenticatedRequest) {
    this.profiles.assertSenior(req.user);
    return this.profiles.questions();
  }

  @Get('regions')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '근무지역 목록 조회' })
  @RegionsDocs()
  regions(@Req() req: AuthenticatedRequest) {
    this.profiles.assertSenior(req.user);
    return this.profiles.regions();
  }

  @Get('seniors/me/profile')
  @Header('Cache-Control', 'private, no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '내 프로필 입력 현황 전체 조회' })
  @ProfileDocs()
  profile(@Req() req: AuthenticatedRequest) {
    return this.profiles.profile(req.user);
  }

  @Patch('seniors/me/basic-info')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({
    summary: '이름·기본정보 저장 (처음 이름을 보낼 때 프로필 생성)',
  })
  @BasicInfoDocs()
  basicInfo(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    this.profiles.assertSenior(req.user);
    return this.profiles.saveBasicInfo(req.user, readBasicInfo(body));
  }

  @Put('seniors/me/consents')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({
    summary: 'AI 처리·선택정보·행정정보 동의와 프로필 공개 저장',
  })
  @ConsentsDocs()
  consents(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    this.profiles.assertSenior(req.user);
    return this.profiles.saveConsents(req.user, readConsents(body));
  }

  @Put('seniors/me/regions')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '희망 근무지역 전체 교체' })
  @WorkRegionDocs()
  workRegions(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    this.profiles.assertSenior(req.user);
    return this.profiles.saveRegions(req.user, readRegions(body));
  }

  @Put('seniors/me/answers')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '선택형 응답 저장 (같은 항목은 덮어씀)' })
  @AnswersDocs()
  answers(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    this.profiles.assertSenior(req.user);
    return this.profiles.saveAnswers(req.user, readAnswers(body));
  }

  @Get('seniors/me/interview')
  @Header('Cache-Control', 'private, no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '프로필 인터뷰 이어하기 상태 조회' })
  @InterviewStateDocs()
  interview(@Req() req: AuthenticatedRequest) {
    return this.profiles.interviewState(req.user);
  }

  @Post('seniors/me/interviews')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '말하기 답변 원문 저장 (AI 동의 필요)' })
  @InterviewCreateDocs()
  saveInterview(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    this.profiles.assertSenior(req.user);
    return this.profiles.saveInterview(req.user, readInterview(body));
  }

  @Post('seniors/me/interview/follow-up')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({
    summary: '추가 질문 1개 생성 (LLM 호출, 저장 안 함, AI 동의 필요)',
  })
  @FollowUpDocs()
  followUp(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    this.profiles.assertSenior(req.user);
    return this.profiles.followUp(req.user, readFollowUpRequest(body));
  }

  @Post('seniors/me/interview/transcribe')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(AudioUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiIncludeEndpoint()
  @ApiOperation({
    summary: '말하기 답변 녹음을 글자로 변환 (저장 안 함, AI 동의 필요)',
  })
  @TranscribeDocs()
  transcribe(
    @Req() req: AuthenticatedRequest,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
    @Body() body: unknown,
  ) {
    this.profiles.assertSenior(req.user);
    return this.profiles.transcribe(
      req.user,
      readTranscribeRequest(file, body),
    );
  }

  @Post('seniors/me/interviews/extract')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({
    summary:
      '원문에서 경력·응답 후보 추출 (LLM 호출, 후보는 저장 안 함, AI 동의 필요)',
  })
  @ExtractDocs()
  extract(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    this.profiles.assertSenior(req.user);
    return this.profiles.extract(req.user, readExtractRequest(body));
  }

  @Get('seniors/me/experiences')
  @Header('Cache-Control', 'private, no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '경력·경험·교육·자격 목록 조회' })
  @ExperienceListDocs()
  experiences(
    @Req() req: AuthenticatedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    this.profiles.assertSenior(req.user);
    return this.profiles.experiences(req.user, readTypeFilter(query));
  }

  @Post('seniors/me/experiences')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '경력·경험·교육·자격 추가 (1~20건)' })
  @ExperienceCreateDocs()
  addExperiences(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    this.profiles.assertSenior(req.user);
    return this.profiles.addExperiences(req.user, readExperiencesCreate(body));
  }

  @Patch('seniors/me/experiences/:id')
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '경력·경험·교육·자격 수정' })
  @ExperienceUpdateDocs()
  updateExperience(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    this.profiles.assertSenior(req.user);
    return this.profiles.updateExperience(req.user, experienceId(id), body);
  }

  @Delete('seniors/me/experiences/:id')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '경력·경험·교육·자격 삭제' })
  @ExperienceRemoveDocs()
  removeExperience(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    this.profiles.assertSenior(req.user);
    return this.profiles.removeExperience(req.user, experienceId(id));
  }

  @Post('seniors/me/evidence-files')
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(EvidenceUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '증빙 사진 업로드와 글자 인식 (후보는 저장 안 함)' })
  @EvidenceUploadDocs()
  uploadEvidence(
    @Req() req: AuthenticatedRequest,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
    @Body() body: unknown,
  ) {
    this.profiles.assertSenior(req.user);
    return this.profiles.uploadEvidence(
      req.user,
      readEvidenceUpload(file, body),
    );
  }

  @Post('seniors/me/evidence-files/:fileKey/ocr')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '올려 둔 증빙 사진으로 글자 인식 재시도' })
  @EvidenceOcrDocs()
  retryOcr(
    @Req() req: AuthenticatedRequest,
    @Param('fileKey') fileKey: string,
  ) {
    this.profiles.assertSenior(req.user);
    return this.profiles.retryOcr(req.user, evidenceFileKey(fileKey));
  }

  @Get('seniors/me/experiences/:id/file')
  @Header('Cache-Control', 'private, no-store')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: '경험에 붙은 증빙 사진 보기' })
  @EvidenceFileDocs()
  async experienceFile(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    this.profiles.assertSenior(req.user);
    const file = await this.profiles.experienceFile(req.user, experienceId(id));
    return new StreamableFile(file.data, { type: file.contentType });
  }
}
