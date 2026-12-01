import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ClovaOcrClient } from './clova-ocr.client.js';
import { EVIDENCE_STORAGE, LocalEvidenceStorage } from './evidence-storage.js';
import { OpenAiClient } from './openai.client.js';
import { SeniorProfileController } from './senior-profile.controller.js';
import { SeniorProfileService } from './senior-profile.service.js';

@Module({
  imports: [AuthModule],
  controllers: [SeniorProfileController],
  providers: [
    SeniorProfileService,
    OpenAiClient,
    ClovaOcrClient,
    { provide: EVIDENCE_STORAGE, useClass: LocalEvidenceStorage },
  ],
})
export class SeniorProfileModule {}
