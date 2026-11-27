import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { SeniorJobsController } from './senior-jobs.controller.js';
import { SeniorJobsService } from './senior-jobs.service.js';

@Module({
  imports: [AuthModule],
  controllers: [SeniorJobsController],
  providers: [SeniorJobsService],
})
export class SeniorJobsModule {}
