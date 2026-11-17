import { Controller, Get } from '@nestjs/common';
import { RecommendationClient } from './recommendation.client.js';

@Controller('api/health')
export class RecommendationController {
  constructor(private readonly recommendation: RecommendationClient) {}

  @Get('recommendation')
  async health() {
    await this.recommendation.health();
    return { status: 'ok', service: 'jobdam-be', recommendation: 'ok' };
  }
}
