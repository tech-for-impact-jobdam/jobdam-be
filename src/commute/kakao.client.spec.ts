import { KakaoCommuteClient } from './kakao.client.js';

describe('KakaoCommuteClient', () => {
  const client = new KakaoCommuteClient();

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('geocodes an address with the Kakao REST API key', async () => {
    vi.stubEnv('KAKAO_REST_API_KEY', 'test-key');
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json({ documents: [{ x: '127.1', y: '37.4' }] }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(client.geocode('서울시 중구 세종대로 1')).resolves.toEqual({
      x: 127.1,
      y: 37.4,
    });
    const [url, options] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.href).toBe(
      'https://dapi.kakao.com/v2/local/search/address.json?query=%EC%84%9C%EC%9A%B8%EC%8B%9C+%EC%A4%91%EA%B5%AC+%EC%84%B8%EC%A2%85%EB%8C%80%EB%A1%9C+1',
    );
    expect(new Headers(options.headers).get('Authorization')).toBe(
      'KakaoAK test-key',
    );
  });

  it('normalizes the fastest public transit route', async () => {
    vi.stubEnv('KAKAO_REST_API_KEY', 'test-key');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          status: 'OK',
          routes: [
            {
              properties: {
                type: 'BUS_AND_SUBWAY',
                totalDistance: 5013,
                totalTime: 2115,
                transfers: 2,
              },
              steps: [
                { properties: { type: 'WALKING', time: 120 } },
                { properties: { type: 'BUS', time: 1995 } },
                { properties: { type: 'WALKING', time: 180 } },
              ],
            },
          ],
        }),
      ),
    );

    await expect(
      client.transit({ x: 127.1, y: 37.4 }, { x: 127.2, y: 37.5 }),
    ).resolves.toEqual({
      durationMinutes: 36,
      totalWalkMinutes: 5,
      longestWalkMinutes: 3,
      transfers: 2,
      routeDetail: {
        routeType: 'BUS_AND_SUBWAY',
        totalDistanceMeters: 5013,
      },
    });
  });

  it('calls Kakao Mobility for a car route with the mobility key', async () => {
    vi.stubEnv('KAKAO_MOBILITY_REST_API_KEY', 'mobility-key');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          routes: [
            {
              result_code: 0,
              result_msg: '길찾기 성공',
              summary: {
                priority: 'RECOMMEND',
                distance: 19032,
                duration: 3494,
                fare: { toll: 0, taxi: 22200 },
              },
            },
          ],
        }),
      ),
    );

    await expect(
      client.car({ x: 127.1, y: 37.4 }, { x: 127.2, y: 37.5 }),
    ).resolves.toMatchObject({
      durationMinutes: 59,
      totalWalkMinutes: null,
      longestWalkMinutes: null,
    });
    const [url, options] = vi.mocked(fetch).mock.calls[0] as [URL, RequestInit];
    expect(url.origin).toBe('https://apis-navi.kakaomobility.com');
    expect(url.pathname).toBe('/v1/directions');
    expect(new Headers(options.headers).get('Authorization')).toBe(
      'KakaoAK mobility-key',
    );
  });

  it('normalizes a Kakao walking route', async () => {
    vi.stubEnv('KAKAO_REST_API_KEY', 'test-key');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          routes: [
            {
              result_code: 0,
              result_message: '길찾기 성공',
              summary: { distance: 900, duration: 720 },
            },
          ],
        }),
      ),
    );

    await expect(
      client.walk({ x: 127.1, y: 37.4 }, { x: 127.2, y: 37.5 }),
    ).resolves.toMatchObject({
      durationMinutes: 12,
      totalWalkMinutes: 12,
      longestWalkMinutes: 12,
    });
    const [url] = vi.mocked(fetch).mock.calls[0] as [URL, RequestInit];
    expect(url.href).toContain('https://dapi.kakao.com/v2/routing/walk');
  });
});
