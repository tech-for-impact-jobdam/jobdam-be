import { Module } from '@nestjs/common';
import { RecommendationClient } from './recommendation.client.js';
import { RecommendationController } from './recommendation.controller.js';

@Module({
  controllers: [RecommendationController],
  providers: [RecommendationClient],
  exports: [RecommendationClient],
})
export class RecommendationModule {}
