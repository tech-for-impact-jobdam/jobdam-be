import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { OrgJobsController } from './org-jobs.controller.js';
import { OrgJobsService } from './org-jobs.service.js';
@Module({
  imports: [AuthModule],
  controllers: [OrgJobsController],
  providers: [OrgJobsService],
})
export class OrgJobsModule {}
