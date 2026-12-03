import { Module } from '@nestjs/common';
import { CommuteService } from './commute.service.js';
import { KakaoCommuteClient } from './kakao.client.js';
import { OpenRouteServiceClient } from './openrouteservice.client.js';

@Module({
  providers: [CommuteService, KakaoCommuteClient, OpenRouteServiceClient],
  exports: [CommuteService],
})
export class CommuteModule {}
