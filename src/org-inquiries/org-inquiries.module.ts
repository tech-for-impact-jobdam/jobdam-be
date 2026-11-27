import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { OrgInquiriesController } from './org-inquiries.controller.js';
import { OrgInquiriesService } from './org-inquiries.service.js';
@Module({
  imports: [AuthModule],
  controllers: [OrgInquiriesController],
  providers: [OrgInquiriesService],
})
export class OrgInquiriesModule {}
