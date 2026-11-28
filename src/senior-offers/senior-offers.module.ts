import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { SeniorOffersController } from './senior-offers.controller.js';
import { SeniorOffersService } from './senior-offers.service.js';
@Module({
  imports: [AuthModule],
  controllers: [SeniorOffersController],
  providers: [SeniorOffersService],
})
export class SeniorOffersModule {}
