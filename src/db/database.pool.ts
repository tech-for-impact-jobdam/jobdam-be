import { createPool, type Pool, type PoolOptions } from 'mysql2/promise';

export const DATABASE_NOT_CONFIGURED =
  'Database is not configured: set DB_HOST, DB_NAME and DB_USER';

/**
 * Creates the app's MySQL pool. mysql2 pools connect lazily, so this never
 * touches the network at boot.
 *
 * Without a configuration it returns a stand-in that rejects every query with a
 * clear error, instead of a driver-default pool that would silently try
 * localhost:3306 with an empty user (possibly reaching an unrelated MySQL).
 */
export function createDatabasePool(config: PoolOptions | null): Pool {
  if (config) return createPool(config);
  const fail = () => Promise.reject(new Error(DATABASE_NOT_CONFIGURED));
  // Covers what drizzle and the health check call: query/execute, and
  // getConnection for transactions. end() succeeds so shutdown stays clean.
  const unconfigured = {
    query: fail,
    execute: fail,
    getConnection: fail,
    end: () => Promise.resolve(),
  };
  return unconfigured as unknown as Pool;
}
