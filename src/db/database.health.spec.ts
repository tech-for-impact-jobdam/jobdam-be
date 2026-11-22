import type { Pool } from 'mysql2/promise';
import { readDatabaseConfig } from './database.config.js';
import { DatabaseHealth } from './database.health.js';

describe('DatabaseHealth', () => {
  const configure = () => {
    vi.stubEnv('DB_HOST', '127.0.0.1');
    vi.stubEnv('DB_PORT', '3307');
    vi.stubEnv('DB_NAME', 'jobdam');
    vi.stubEnv('DB_USER', 'jobdam_app');
    vi.stubEnv('DB_PASSWORD', 'secret');
  };
  const poolWith = (query: ReturnType<typeof vi.fn>) =>
    ({ query }) as unknown as Pool;

  afterEach(() => vi.unstubAllEnvs());

  it('runs SELECT 1 with a short timeout', async () => {
    configure();
    const query = vi.fn().mockResolvedValue([[{ 1: 1 }], []]);
    await expect(new DatabaseHealth(poolWith(query)).check()).resolves.toBe(
      undefined,
    );
    expect(query).toHaveBeenCalledWith({ sql: 'SELECT 1', timeout: 2000 });
  });

  it('returns 503 without driver details when the query fails', async () => {
    configure();
    const query = vi
      .fn()
      .mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:3307'));
    const error = await new DatabaseHealth(poolWith(query))
      .check()
      .catch((e: unknown) => e);
    expect(error).toMatchObject({
      status: 503,
      message: 'Database unavailable',
    });
    expect(JSON.stringify(error)).not.toContain('ECONNREFUSED');
  });

  it.each(['DB_HOST', 'DB_NAME', 'DB_USER'])(
    'returns 503 without querying when %s is missing',
    async (key) => {
      configure();
      vi.stubEnv(key, '');
      const query = vi.fn();
      await expect(
        new DatabaseHealth(poolWith(query)).check(),
      ).rejects.toMatchObject({ status: 503 });
      expect(query).not.toHaveBeenCalled();
    },
  );
});

describe('readDatabaseConfig', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('defaults the port to 3306 and ignores migration credentials', () => {
    vi.stubEnv('DB_HOST', 'db');
    vi.stubEnv('DB_PORT', '');
    vi.stubEnv('DB_NAME', 'jobdam');
    vi.stubEnv('DB_USER', 'jobdam_app');
    vi.stubEnv('DB_PASSWORD', 'app-secret');
    vi.stubEnv('DB_MIGRATION_USER', 'jobdam_migrator');
    vi.stubEnv('DB_MIGRATION_PASSWORD', 'migrator-secret');
    const config = readDatabaseConfig();
    expect(config).toMatchObject({
      host: 'db',
      port: 3306,
      user: 'jobdam_app',
      password: 'app-secret',
    });
    expect(JSON.stringify(config)).not.toContain('migrator');
  });

  it('rejects an invalid port', () => {
    vi.stubEnv('DB_HOST', 'db');
    vi.stubEnv('DB_NAME', 'jobdam');
    vi.stubEnv('DB_USER', 'jobdam_app');
    vi.stubEnv('DB_PORT', 'abc');
    expect(readDatabaseConfig()).toBeNull();
  });
});
