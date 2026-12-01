import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export type MatchingValue = Record<string, unknown>;

export interface MatchingSeniorInput {
  id: number;
  values: MatchingValue;
}

export interface MatchingJobInput {
  id: number;
  values: MatchingValue;
}

export interface MatchingPairInput {
  seniorId: number;
  jobId: number;
}

export interface MatchingRequest {
  runId: number;
  recruitmentId: number;
  seniors: MatchingSeniorInput[];
  jobs: MatchingJobInput[];
  excludedPairs?: MatchingPairInput[];
}

export interface MatchingNotReadyResponse {
  code: 'MATCHING_ALGORITHM_NOT_READY';
  message: string;
}

@Injectable()
export class RecommendationClient {
  private async request(path: string, body: MatchingRequest) {
    try {
      const url = this.endpoint(path);
      const headers = this.headers();
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          ...Object.fromEntries(headers.entries()),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
        redirect: 'error',
      });
      const payload: unknown = await response.json().catch(() => null);
      const notReadyMessage = this.notReadyMessage(payload);
      if (response.status === 501 && notReadyMessage) {
        throw new ServiceUnavailableException(notReadyMessage);
      }
      if (!response.ok) throw new Error();
      return payload;
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException(
        'Recommendation service unavailable',
      );
    }
  }

  async check(body: MatchingRequest): Promise<unknown> {
    return this.request('/matching/check', body);
  }

  async optimize(body: MatchingRequest): Promise<unknown> {
    return this.request('/matching/optimize', body);
  }

  async health(): Promise<{ status: 'ok'; service: 'jobdam-recommendation' }> {
    try {
      const url = this.endpoint('/health');
      const headers = this.headers();
      const response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error();
      }
      const body: unknown = await response.json();
      if (
        !body ||
        typeof body !== 'object' ||
        !('status' in body) ||
        body.status !== 'ok' ||
        !('service' in body) ||
        body.service !== 'jobdam-recommendation'
      )
        throw new Error();
      return { status: 'ok', service: 'jobdam-recommendation' };
    } catch {
      // Do not expose upstream responses, URLs or credentials to API callers.
      throw new ServiceUnavailableException(
        'Recommendation service unavailable',
      );
    }
  }

  private endpoint(path: string): URL {
    const base = process.env.RECOMMENDATION_BASE_URL;
    if (!base || /[\\\s]/.test(base)) throw new Error();
    const url = new URL(base);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error();
    url.pathname = `${url.pathname.replace(/\/+$/, '')}${path}`;
    return url;
  }

  private headers(): Headers {
    const headers = new Headers({ Accept: 'application/json' });
    const key = process.env.RECOMMENDATION_API_KEY;
    if (key) {
      if (process.env.RECOMMENDATION_BASE_URL?.startsWith('http://'))
        throw new Error();
      if (!/^[0-9a-f]{64}$/.test(key)) throw new Error();
      headers.set('X-Dev-Api-Key', key);
    }
    return headers;
  }

  private notReadyMessage(payload: unknown): string | null {
    const detail =
      !!payload && typeof payload === 'object' && 'detail' in payload
        ? payload.detail
        : payload;
    if (
      !!detail &&
      typeof detail === 'object' &&
      'code' in detail &&
      detail.code === 'MATCHING_ALGORITHM_NOT_READY' &&
      'message' in detail &&
      typeof detail.message === 'string'
    )
      return detail.message;
    return null;
  }
}
