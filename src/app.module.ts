import { Module } from '@nestjs/common';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ConsentsModule } from './consents/consents.module.js';
import { AuthModule } from './auth/auth.module.js';
import { BusinessModule } from './business/business.module.js';
import { SeniorOffersModule } from './senior-offers/senior-offers.module.js';
import { SeniorJobsModule } from './senior-jobs/senior-jobs.module.js';
import { SeniorProfileModule } from './senior-profile/senior-profile.module.js';
import { OrgInquiriesModule } from './org-inquiries/org-inquiries.module.js';
import { OrgJobsModule } from './org-jobs/org-jobs.module.js';
import { OrgSeniorsModule } from './org-seniors/org-seniors.module.js';
import { DatabaseModule } from './db/database.module.js';
import { RecommendationClient } from './recommendation/recommendation.client.js';
import { RecommendationController } from './recommendation/recommendation.controller.js';
import { MatchingModule } from './matching/matching.module.js';

const { ObserveModule, ObserveInstrument: instrument } = createObserveModule();
const observeEnabled = Boolean(
  process.env.OBSERVE_APP_KEY && process.env.OBSERVE_APP_SECRET,
);
export const ObserveInstrument = observeEnabled ? instrument : undefined;

@Module({
  imports: [
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ...(observeEnabled
      ? [
          ObserveModule.forRoot({
            appKey: process.env.OBSERVE_APP_KEY!,
            appSecret: process.env.OBSERVE_APP_SECRET!,
            serviceId: 'jobdam-be',
          }),
        ]
      : []),
    DatabaseModule,
    AuthModule,
    BusinessModule,
    ConsentsModule,
    OrgJobsModule,
    SeniorJobsModule,
    SeniorProfileModule,
    SeniorOffersModule,
    OrgInquiriesModule,
    OrgSeniorsModule,
    MatchingModule,
  ],
  controllers: [AppController, RecommendationController],
  providers: [AppService, RecommendationClient],
})
export class AppModule {}
