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
import {
  OpenRouteServiceClient,
  type WalkingAccessibility,
} from './openrouteservice.client.js';

export type CommuteRequest = {
  originAddress: string;
  destinationAddress: string;
  departureTime: string;
  workDays: string[];
  routeMode?: 'TRANSIT' | 'WALK' | 'CAR';
};

export type CommuteEstimate = {
  id: number;
  status: 'SUCCESS' | 'FAILED';
  durationMinutes: number | null;
  totalWalkMinutes: number | null;
  longestWalkMinutes: number | null;
  transfers: number | null;
  stairs: boolean | null;
  slope: boolean | null;
};

const MAP_PROVIDER = 'KAKAO_MAP';
const MOBILITY_PROVIDER = 'KAKAO_MOBILITY';
const MAP_PROVIDER_VERSION =
  process.env.COMMUTE_PROVIDER_VERSION ?? 'kakao-rest-v1+ors-accessibility-v1';
const MOBILITY_PROVIDER_VERSION =
  process.env.COMMUTE_MOBILITY_PROVIDER_VERSION ?? 'kakao-mobility-v1';

@Injectable()
export class CommuteService {
  private readonly coordinates = new Map<string, { x: number; y: number }>();

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly kakao: KakaoCommuteClient,
    private readonly openRouteService: OpenRouteServiceClient,
  ) {}

  async estimate(input: CommuteRequest): Promise<CommuteEstimate> {
    const routeMode = input.routeMode ?? 'TRANSIT';
    const provider = routeMode === 'CAR' ? MOBILITY_PROVIDER : MAP_PROVIDER;
    const providerVersion =
      routeMode === 'CAR'
        ? MOBILITY_PROVIDER_VERSION
        : MAP_PROVIDER_VERSION;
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
          eq(commuteEstimate.routeMode, routeMode),
          eq(commuteEstimate.departureTime, input.departureTime),
          eq(commuteEstimate.workDaysHash, workDaysHash),
          eq(commuteEstimate.provider, provider),
          eq(commuteEstimate.providerVersion, providerVersion),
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
      const route =
        routeMode === 'CAR'
          ? await this.kakao.car(origin, destination)
          : routeMode === 'WALK'
            ? await this.kakao.walk(origin, destination)
          : await this.kakao.transit(origin, destination);
      const accessibility =
        routeMode === 'WALK'
          ? await this.openRouteService
              .walkingAccessibility(origin, destination)
              .catch(() => null)
          : null;
      return this.save(
        input,
        originKey,
        destinationKey,
        workDaysHash,
        route,
        routeMode,
        provider,
        providerVersion,
        accessibility,
      );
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
    routeMode: 'TRANSIT' | 'WALK' | 'CAR',
    provider: string,
    providerVersion: string,
    accessibility: WalkingAccessibility | null,
  ): Promise<CommuteEstimate> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.ttlMs());
    const cacheWhere = and(
      eq(commuteEstimate.originKey, originKey),
      eq(commuteEstimate.destinationKey, destinationKey),
      eq(commuteEstimate.routeMode, routeMode),
      eq(commuteEstimate.departureTime, input.departureTime),
      eq(commuteEstimate.workDaysHash, workDaysHash),
      eq(commuteEstimate.provider, provider),
      eq(commuteEstimate.providerVersion, providerVersion),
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
      longestWalkMinutes: route.longestWalkMinutes,
      transfers: route.transfers,
      stairs: accessibility?.stairs ?? null,
      slope: accessibility?.slope ?? null,
      routeDetail: accessibility
        ? { ...route.routeDetail, accessibility: accessibility.routeDetail }
        : route.routeDetail,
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
        longestWalkMinutes: route.longestWalkMinutes,
        transfers: route.transfers,
        stairs: accessibility?.stairs ?? null,
        slope: accessibility?.slope ?? null,
      };
    }
    const inserted = await this.db
      .insert(commuteEstimate)
      .values({
        originKey,
        destinationKey,
        routeMode,
        departureTime: input.departureTime,
        workDaysHash,
        provider,
        providerVersion,
        ...values,
      })
      .$returningId();
    return {
      id: inserted[0].id,
      status: 'SUCCESS',
      durationMinutes: route.durationMinutes,
      totalWalkMinutes: route.totalWalkMinutes,
      longestWalkMinutes: route.longestWalkMinutes,
      transfers: route.transfers,
      stairs: accessibility?.stairs ?? null,
      slope: accessibility?.slope ?? null,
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
      longestWalkMinutes: row.longestWalkMinutes,
      transfers: row.transfers,
      stairs: row.stairs,
      slope: row.slope,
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
