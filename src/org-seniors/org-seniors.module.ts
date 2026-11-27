import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { OrgSeniorsController } from './org-seniors.controller.js';
import { OrgSeniorsService } from './org-seniors.service.js';
import { OrgDashboardService } from './org-dashboard.service.js';
@Module({
  imports: [AuthModule],
  controllers: [OrgSeniorsController],
  providers: [OrgSeniorsService, OrgDashboardService],
})
export class OrgSeniorsModule {}
