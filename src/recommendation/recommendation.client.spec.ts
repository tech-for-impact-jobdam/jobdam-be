import { RecommendationClient } from './recommendation.client.js';

describe('RecommendationClient', () => {
  const client = new RecommendationClient();
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each(['development', 'production'])(
    'sends configured key in %s mode',
    async (mode) => {
      vi.stubEnv('NODE_ENV', mode);
      vi.stubEnv(
        'RECOMMENDATION_BASE_URL',
        'https://example.com/recommendation/',
      );
      vi.stubEnv('RECOMMENDATION_API_KEY', 'a'.repeat(64));
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          Response.json({ status: 'ok', service: 'jobdam-recommendation' }),
        );
      vi.stubGlobal('fetch', fetchMock);
      await expect(client.health()).resolves.toEqual({
        status: 'ok',
        service: 'jobdam-recommendation',
      });
      const [url, options] = fetchMock.mock.calls[0] as [URL, RequestInit];
      expect(url.href).toBe('https://example.com/recommendation/health');
      expect(new Headers(options.headers).get('X-Dev-Api-Key')).toBe(
        'a'.repeat(64),
      );
      expect(options.redirect).toBe('error');
      expect(options.signal).toBeInstanceOf(AbortSignal);
    },
  );

  it('calls internal HTTP without a key', async () => {
    vi.stubEnv('RECOMMENDATION_BASE_URL', 'http://recommendation:8000');
    vi.stubEnv('RECOMMENDATION_API_KEY', '');
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json({ status: 'ok', service: 'jobdam-recommendation' }),
      );
    vi.stubGlobal('fetch', fetchMock);
    await client.health();
    const [url, options] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.href).toBe('http://recommendation:8000/health');
    expect(new Headers(options.headers).has('X-Dev-Api-Key')).toBe(false);
  });

  it('rejects plaintext keys and malformed configuration before sending', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    for (const [base, key] of [
      ['', ''],
      ['ftp://host', ''],
      ['https://user:pass@host', ''],
      ['https://host?query=secret', ''],
      ['https://host#fragment', ''],
      ['http://recommendation:8000', 'a'.repeat(64)],
      ['https://host', 'invalid'],
    ]) {
      vi.stubEnv('RECOMMENDATION_BASE_URL', base);
      vi.stubEnv('RECOMMENDATION_API_KEY', key);
      await expect(client.health()).rejects.toThrow(
        'Recommendation service unavailable',
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects invalid health responses and hides upstream failures', async () => {
    vi.stubEnv('RECOMMENDATION_BASE_URL', 'http://recommendation:8000');
    vi.stubEnv('RECOMMENDATION_API_KEY', '');
    for (const response of [
      new Response('private details', { status: 500 }),
      Response.json({ status: 'ok', service: 'different' }),
      new Response('not-json'),
    ]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
      await expect(client.health()).rejects.toThrow(
        'Recommendation service unavailable',
      );
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('private connection details')),
    );
    await expect(client.health()).rejects.toThrow(
      'Recommendation service unavailable',
    );
  });
});
