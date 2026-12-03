import { OpenRouteServiceClient } from './openrouteservice.client.js';

describe('OpenRouteServiceClient', () => {
  const client = new OpenRouteServiceClient();

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('returns null when the ORS key is not configured', async () => {
    await expect(
      client.walkingAccessibility(
        { x: 127.1, y: 37.4 },
        { x: 127.2, y: 37.5 },
      ),
    ).resolves.toBeNull();
  });

  it('normalizes steps and steepness metadata', async () => {
    vi.stubEnv('OPENROUTESERVICE_API_KEY', 'ors-key');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          routes: [
            {
              summary: { distance: 1200, duration: 900 },
              extras: {
                waytype: { values: [[0, 5, 8]] },
                steepness: { values: [[0, 5, 2]] },
              },
            },
          ],
        }),
      ),
    );

    await expect(
      client.walkingAccessibility(
        { x: 127.1, y: 37.4 },
        { x: 127.2, y: 37.5 },
      ),
    ).resolves.toEqual({
      stairs: true,
      slope: true,
      routeDetail: {
        provider: 'OPENROUTESERVICE',
        profile: 'foot-walking',
        distanceMeters: 1200,
        durationSeconds: 900,
        maxSteepnessLevel: 2,
        slopeLevelThreshold: 2,
      },
    });

    const [url, options] = vi.mocked(fetch).mock.calls[0] as [URL, RequestInit];
    expect(url.href).toBe(
      'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/json',
    );
    expect(new Headers(options.headers).get('Authorization')).toBe('ors-key');
    expect(JSON.parse(String(options.body))).toMatchObject({
      coordinates: [
        [127.1, 37.4],
        [127.2, 37.5],
      ],
      extra_info: ['waytype', 'steepness'],
    });
  });
});
