import { Module } from '@nestjs/common';
import { CommuteService } from './commute.service.js';
import { KakaoCommuteClient } from './kakao.client.js';

@Module({
  providers: [CommuteService, KakaoCommuteClient],
  exports: [CommuteService],
})
export class CommuteModule {}
