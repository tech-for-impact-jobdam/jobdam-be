import { ServiceUnavailableException } from '@nestjs/common';
import type { Coordinate } from './kakao.client.js';

export type WalkingAccessibility = {
  stairs: boolean | null;
  slope: boolean | null;
  routeDetail: Record<string, unknown>;
};

type OrsResponse = {
  routes?: Array<{
    summary?: { distance?: number; duration?: number };
    extras?: {
      waytype?: { values?: Array<[number, number, number]> };
      steepness?: { values?: Array<[number, number, number]> };
    };
  }>;
};

const ORS_BASE_URL = 'https://api.heigit.org/openrouteservice/';
const STEPS_WAYTYPE = 8;

/** OpenRouteService enrichment for pedestrian accessibility metadata. */
export class OpenRouteServiceClient {
  private get apiKey() {
    return process.env.OPENROUTESERVICE_API_KEY?.trim() ?? '';
  }

  async walkingAccessibility(
    origin: Coordinate,
    destination: Coordinate,
  ): Promise<WalkingAccessibility | null> {
    if (!this.apiKey) return null;

    const url = new URL('v2/directions/foot-walking/json', ORS_BASE_URL);
    const body = {
      coordinates: [
        [origin.x, origin.y],
        [destination.x, destination.y],
      ],
      instructions: false,
      extra_info: ['waytype', 'steepness'],
    };
    const response = await this.request<OrsResponse>(url, body);
    const route = response.routes?.[0];
    if (!route) throw new ServiceUnavailableException('ORS returned no walking route');

    const waytypeValues = route.extras?.waytype?.values ?? [];
    const steepnessValues = route.extras?.steepness?.values ?? [];
    const steepnessLevels = steepnessValues
      .map(([, , value]) => value)
      .filter((value) => Number.isFinite(value));
    const slopeLevelThreshold = this.slopeLevelThreshold();
    const maxSteepnessLevel = steepnessLevels.length
      ? Math.max(...steepnessLevels.map((value) => Math.abs(value)))
      : null;

    return {
      stairs: waytypeValues.length
        ? waytypeValues.some(([, , value]) => value === STEPS_WAYTYPE)
        : null,
      slope: maxSteepnessLevel === null
        ? null
        : maxSteepnessLevel >= slopeLevelThreshold,
      routeDetail: {
        provider: 'OPENROUTESERVICE',
        profile: 'foot-walking',
        distanceMeters: route.summary?.distance ?? null,
        durationSeconds: route.summary?.duration ?? null,
        maxSteepnessLevel,
        slopeLevelThreshold,
      },
    };
  }

  private slopeLevelThreshold() {
    const value = Number(process.env.ORS_SLOPE_LEVEL_THRESHOLD ?? 2);
    return Number.isInteger(value) && value >= 1 && value <= 5 ? value : 2;
  }

  private async request<T>(url: URL, body: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: this.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
    } catch {
      throw new ServiceUnavailableException(
        'OpenRouteService provider unavailable',
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ServiceUnavailableException(
        'OpenRouteService provider rejected the request',
      );
    }
    return (await response.json()) as T;
  }
}
