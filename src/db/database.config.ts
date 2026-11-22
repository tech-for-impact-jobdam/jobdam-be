import type { PoolOptions } from 'mysql2/promise';

/**
 * Pool options from DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD, or null when the
 * app is started without a database (local runs without MySQL, unit tests).
 * DB_MIGRATION_* belong to drizzle-kit only and are intentionally not read here.
 */
export function readDatabaseConfig(): PoolOptions | null {
  const host = process.env.DB_HOST;
  const database = process.env.DB_NAME;
  const user = process.env.DB_USER;
  const port = Number(process.env.DB_PORT || 3306);
  if (!host || !database || !user || !Number.isInteger(port) || port <= 0)
    return null;
  return {
    host,
    port,
    database,
    user,
    password: process.env.DB_PASSWORD ?? '',
    charset: 'utf8mb4_unicode_ci',
    // DATETIME values are written by MySQL (CURRENT_TIMESTAMP) in the server's
    // UTC clock; read and write JS Dates as UTC so they round-trip unchanged.
    timezone: 'Z',
    connectionLimit: 10,
    connectTimeout: 3000,
    enableKeepAlive: true,
  };
}
