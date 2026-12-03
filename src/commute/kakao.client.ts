import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export type Coordinate = { x: number; y: number };

export type TransitRoute = {
  durationMinutes: number;
  totalWalkMinutes: number | null;
  longestWalkMinutes: number | null;
  transfers: number | null;
  routeDetail: Record<string, unknown>;
};

type KakaoAddressResponse = {
  documents?: Array<{ x?: string; y?: string }>;
};

type KakaoTransitResponse = {
  status?: string;
  routes?: Array<{
    properties?: {
      type?: string;
      totalDistance?: number;
      totalTime?: number;
      transfers?: number;
    };
    steps?: Array<{
      properties?: { type?: string; time?: number };
    }>;
  }>;
};

type KakaoCarResponse = {
  routes?: Array<{
    result_code?: number;
    result_msg?: string;
    summary?: {
      distance?: number;
      duration?: number;
      priority?: string;
      fare?: { toll?: number; taxi?: number };
    };
  }>;
};

type KakaoWalkingResponse = {
  routes?: Array<{
    result_code?: number;
    result_message?: string;
    summary?: { distance?: number; duration?: number };
  }>;
};

const KAKAO_BASE_URL = 'https://dapi.kakao.com';
const KAKAO_MOBILITY_BASE_URL = 'https://apis-navi.kakaomobility.com';

@Injectable()
export class KakaoCommuteClient {
  private get apiKey() {
    const key = process.env.KAKAO_REST_API_KEY;
    if (!key)
      throw new ServiceUnavailableException(
        'Kakao commute provider is not configured',
      );
    return key;
  }

  private get mobilityApiKey() {
    const key = process.env.KAKAO_MOBILITY_REST_API_KEY;
    if (!key)
      throw new ServiceUnavailableException(
        'Kakao Mobility commute provider is not configured',
      );
    return key;
  }

  async geocode(address: string): Promise<Coordinate> {
    const url = new URL('/v2/local/search/address.json', KAKAO_BASE_URL);
    url.searchParams.set('query', address);
    const body = await this.request<KakaoAddressResponse>(url, this.apiKey);
    const document = body.documents?.[0];
    const x = Number(document?.x);
    const y = Number(document?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y))
      throw new ServiceUnavailableException(
        'Kakao could not geocode the address',
      );
    return { x, y };
  }

  async transit(
    origin: Coordinate,
    destination: Coordinate,
  ): Promise<TransitRoute> {
    const url = new URL('/v2/routing/publictraffic', KAKAO_BASE_URL);
    url.searchParams.set('start_x', String(origin.x));
    url.searchParams.set('start_y', String(origin.y));
    url.searchParams.set('end_x', String(destination.x));
    url.searchParams.set('end_y', String(destination.y));
    const body = await this.request<KakaoTransitResponse>(url, this.apiKey);
    const route = body.routes?.[0];
    const totalSeconds = route?.properties?.totalTime;
    if (body.status !== 'OK' || !route || !Number.isFinite(totalSeconds))
      throw new ServiceUnavailableException('Kakao returned no transit route');
    const steps = route.steps ?? [];
    let totalWalkSeconds = 0;
    let currentWalkSeconds = 0;
    let longestWalkSeconds = 0;
    for (const step of steps) {
      if (step.properties?.type === 'WALKING') {
        const seconds = step.properties?.time ?? 0;
        totalWalkSeconds += seconds;
        currentWalkSeconds += seconds;
        longestWalkSeconds = Math.max(longestWalkSeconds, currentWalkSeconds);
      } else {
        currentWalkSeconds = 0;
      }
    }
    return {
      durationMinutes: Math.ceil(Number(totalSeconds) / 60),
      totalWalkMinutes: totalWalkSeconds
        ? Math.ceil(totalWalkSeconds / 60)
        : null,
      longestWalkMinutes: longestWalkSeconds
        ? Math.ceil(longestWalkSeconds / 60)
        : null,
      transfers: route.properties?.transfers ?? null,
      routeDetail: {
        routeType: route.properties?.type ?? null,
        totalDistanceMeters: route.properties?.totalDistance ?? null,
      },
    };
  }

  async car(
    origin: Coordinate,
    destination: Coordinate,
  ): Promise<TransitRoute> {
    const url = new URL('/v1/directions', KAKAO_MOBILITY_BASE_URL);
    url.searchParams.set('origin', `${origin.x},${origin.y}`);
    url.searchParams.set('destination', `${destination.x},${destination.y}`);
    url.searchParams.set('priority', 'RECOMMEND');
    url.searchParams.set('summary', 'true');
    const body = await this.request<KakaoCarResponse>(
      url,
      this.mobilityApiKey,
    );
    const route = body.routes?.[0];
    const durationSeconds = route?.summary?.duration;
    if (
      route?.result_code !== 0 ||
      !route.summary ||
      !Number.isFinite(durationSeconds)
    )
      throw new ServiceUnavailableException(
        route?.result_msg ?? 'Kakao Mobility returned no car route',
      );
    return {
      durationMinutes: Math.ceil(Number(durationSeconds) / 60),
      totalWalkMinutes: null,
      longestWalkMinutes: null,
      transfers: null,
      routeDetail: {
        routeType: 'CAR',
        priority: route.summary.priority ?? 'RECOMMEND',
        totalDistanceMeters: route.summary.distance ?? null,
        toll: route.summary.fare?.toll ?? null,
        taxiFare: route.summary.fare?.taxi ?? null,
      },
    };
  }

  async walk(
    origin: Coordinate,
    destination: Coordinate,
  ): Promise<TransitRoute> {
    const url = new URL('/v2/routing/walk', KAKAO_BASE_URL);
    url.searchParams.set('start_x', String(origin.x));
    url.searchParams.set('start_y', String(origin.y));
    url.searchParams.set('end_x', String(destination.x));
    url.searchParams.set('end_y', String(destination.y));
    const body = await this.request<KakaoWalkingResponse>(url, this.apiKey);
    const route = body.routes?.[0];
    const durationSeconds = route?.summary?.duration;
    if (
      route?.result_code !== 0 ||
      !route.summary ||
      !Number.isFinite(durationSeconds)
    )
      throw new ServiceUnavailableException(
        route?.result_message ?? 'Kakao returned no walking route',
      );
    return {
      durationMinutes: Math.ceil(Number(durationSeconds) / 60),
      totalWalkMinutes: Math.ceil(Number(durationSeconds) / 60),
      longestWalkMinutes: Math.ceil(Number(durationSeconds) / 60),
      transfers: null,
      routeDetail: {
        routeType: 'WALK',
        totalDistanceMeters: route.summary.distance ?? null,
      },
    };
  }

  private async request<T>(url: URL, apiKey: string): Promise<T> {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: {
          Authorization: `KakaoAK ${apiKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
    } catch {
      throw new ServiceUnavailableException(
        'Kakao commute provider unavailable',
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ServiceUnavailableException(
        'Kakao commute provider rejected the request',
      );
    }
    return (await response.json()) as T;
  }
}
