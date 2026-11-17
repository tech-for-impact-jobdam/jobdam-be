import { Injectable, ServiceUnavailableException } from '@nestjs/common';

@Injectable()
export class RecommendationClient {
  async health(): Promise<{ status: 'ok'; service: 'jobdam-recommendation' }> {
    try {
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
      url.pathname = `${url.pathname.replace(/\/+$/, '')}/health`;

      const headers = new Headers({ Accept: 'application/json' });
      const key = process.env.RECOMMENDATION_API_KEY;
      if (key) {
        if (url.protocol !== 'https:' || !/^[0-9a-f]{64}$/.test(key))
          throw new Error();
        headers.set('X-Dev-Api-Key', key);
      }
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
}
