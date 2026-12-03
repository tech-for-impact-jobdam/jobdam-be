import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { MatchingController } from './matching.controller.js';
import { MatchingService } from './matching.service.js';
import { MatchingMockService } from './matching.mock.js';
import { CommuteModule } from '../commute/commute.module.js';
import { RecommendationModule } from '../recommendation/recommendation.module.js';
import { MatchingEngine } from './matching.engine.js';

@Module({
  imports: [AuthModule, CommuteModule, RecommendationModule],
  controllers: [MatchingController],
  providers: [MatchingService, MatchingMockService, MatchingEngine],
})
export class MatchingModule {}
