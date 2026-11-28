import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { SeniorProfileController } from './senior-profile.controller.js';
import { SeniorProfileService } from './senior-profile.service.js';

@Module({
  imports: [AuthModule],
  controllers: [SeniorProfileController],
  providers: [SeniorProfileService],
})
export class SeniorProfileModule {}
