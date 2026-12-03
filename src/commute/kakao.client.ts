import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export type Coordinate = { x: number; y: number };

export type TransitRoute = {
  durationMinutes: number;
  totalWalkMinutes: number | null;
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

const KAKAO_BASE_URL = 'https://dapi.kakao.com';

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

  async geocode(address: string): Promise<Coordinate> {
    const url = new URL('/v2/local/search/address.json', KAKAO_BASE_URL);
    url.searchParams.set('query', address);
    const body = await this.request<KakaoAddressResponse>(url);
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
    const body = await this.request<KakaoTransitResponse>(url);
    const route = body.routes?.[0];
    const totalSeconds = route?.properties?.totalTime;
    if (body.status !== 'OK' || !route || !Number.isFinite(totalSeconds))
      throw new ServiceUnavailableException('Kakao returned no transit route');
    const steps = route.steps ?? [];
    const totalWalkSeconds = steps
      .filter((step) => step.properties?.type === 'WALKING')
      .reduce((sum, step) => sum + (step.properties?.time ?? 0), 0);
    return {
      durationMinutes: Math.ceil(Number(totalSeconds) / 60),
      totalWalkMinutes: totalWalkSeconds
        ? Math.ceil(totalWalkSeconds / 60)
        : null,
      transfers: route.properties?.transfers ?? null,
      routeDetail: {
        routeType: route.properties?.type ?? null,
        totalDistanceMeters: route.properties?.totalDistance ?? null,
      },
    };
  }

  private async request<T>(url: URL): Promise<T> {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { Authorization: `KakaoAK ${this.apiKey}` },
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
