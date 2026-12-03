import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import { commuteEstimate } from '../db/schema.js';
import { KakaoCommuteClient, type TransitRoute } from './kakao.client.js';

export type CommuteRequest = {
  originAddress: string;
  destinationAddress: string;
  departureTime: string;
  workDays: string[];
};

export type CommuteEstimate = {
  id: number;
  status: 'SUCCESS' | 'FAILED';
  durationMinutes: number | null;
  totalWalkMinutes: number | null;
  transfers: number | null;
};

const PROVIDER = 'KAKAO';
const ROUTE_MODE = 'TRANSIT' as const;
const PROVIDER_VERSION =
  process.env.COMMUTE_PROVIDER_VERSION ?? 'kakao-rest-v1';

@Injectable()
export class CommuteService {
  private readonly coordinates = new Map<string, { x: number; y: number }>();

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly kakao: KakaoCommuteClient,
  ) {}

  async estimate(input: CommuteRequest): Promise<CommuteEstimate> {
    const originKey = this.key(input.originAddress);
    const destinationKey = this.key(input.destinationAddress);
    const workDaysHash = this.hash(JSON.stringify([...input.workDays].sort()));
    const now = new Date();
    const [cached] = await this.db
      .select()
      .from(commuteEstimate)
      .where(
        and(
          eq(commuteEstimate.originKey, originKey),
          eq(commuteEstimate.destinationKey, destinationKey),
          eq(commuteEstimate.routeMode, ROUTE_MODE),
          eq(commuteEstimate.departureTime, input.departureTime),
          eq(commuteEstimate.workDaysHash, workDaysHash),
          eq(commuteEstimate.provider, PROVIDER),
          eq(commuteEstimate.providerVersion, PROVIDER_VERSION),
          gt(commuteEstimate.expiresAt, now),
        ),
      )
      .limit(1);
    if (cached) return this.toEstimate(cached);

    try {
      const [origin, destination] = await Promise.all([
        this.geocodeCached(input.originAddress),
        this.geocodeCached(input.destinationAddress),
      ]);
      const route = await this.kakao.transit(origin, destination);
      return this.save(input, originKey, destinationKey, workDaysHash, route);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException('Commute estimate failed');
    }
  }

  private async geocodeCached(address: string) {
    const key = address.trim();
    const cached = this.coordinates.get(key);
    if (cached) return cached;
    const coordinate = await this.kakao.geocode(key);
    this.coordinates.set(key, coordinate);
    return coordinate;
  }

  private async save(
    input: CommuteRequest,
    originKey: string,
    destinationKey: string,
    workDaysHash: string,
    route: TransitRoute,
  ): Promise<CommuteEstimate> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.ttlMs());
    const cacheWhere = and(
      eq(commuteEstimate.originKey, originKey),
      eq(commuteEstimate.destinationKey, destinationKey),
      eq(commuteEstimate.routeMode, ROUTE_MODE),
      eq(commuteEstimate.departureTime, input.departureTime),
      eq(commuteEstimate.workDaysHash, workDaysHash),
      eq(commuteEstimate.provider, PROVIDER),
      eq(commuteEstimate.providerVersion, PROVIDER_VERSION),
    );
    const [existing] = await this.db
      .select({ id: commuteEstimate.id })
      .from(commuteEstimate)
      .where(cacheWhere)
      .limit(1);
    const values = {
      status: 'SUCCESS' as const,
      durationMinutes: route.durationMinutes,
      totalWalkMinutes: route.totalWalkMinutes,
      longestWalkMinutes: null,
      transfers: route.transfers,
      stairs: null,
      slope: null,
      routeDetail: route.routeDetail,
      calculatedAt: now,
      expiresAt,
    };
    if (existing) {
      await this.db
        .update(commuteEstimate)
        .set(values)
        .where(eq(commuteEstimate.id, existing.id));
      return {
        id: existing.id,
        status: 'SUCCESS',
        durationMinutes: route.durationMinutes,
        totalWalkMinutes: route.totalWalkMinutes,
        transfers: route.transfers,
      };
    }
    const inserted = await this.db
      .insert(commuteEstimate)
      .values({
        originKey,
        destinationKey,
        routeMode: ROUTE_MODE,
        departureTime: input.departureTime,
        workDaysHash,
        provider: PROVIDER,
        providerVersion: PROVIDER_VERSION,
        ...values,
      })
      .$returningId();
    return {
      id: inserted[0].id,
      status: 'SUCCESS',
      durationMinutes: route.durationMinutes,
      totalWalkMinutes: route.totalWalkMinutes,
      transfers: route.transfers,
    };
  }

  private toEstimate(
    row: typeof commuteEstimate.$inferSelect,
  ): CommuteEstimate {
    return {
      id: row.id,
      status: row.status,
      durationMinutes: row.durationMinutes,
      totalWalkMinutes: row.totalWalkMinutes,
      transfers: row.transfers,
    };
  }

  private ttlMs() {
    const seconds = Number(process.env.COMMUTE_CACHE_TTL_SECONDS ?? 86400);
    return (Number.isFinite(seconds) && seconds > 0 ? seconds : 86400) * 1000;
  }

  private key(value: string) {
    return this.hash(`address:${value.trim()}`);
  }

  private hash(value: string) {
    const salt = process.env.COMMUTE_CACHE_HASH_SALT;
    if (!salt)
      throw new ServiceUnavailableException(
        'Commute cache hash salt is not configured',
      );
    return createHash('sha256').update(`${salt}:${value}`).digest('hex');
  }
}
