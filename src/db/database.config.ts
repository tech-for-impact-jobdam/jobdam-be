import { readFileSync } from 'node:fs';
import type { ConnectionOptions, PoolOptions } from 'mysql2/promise';

/**
 * Reads a secret from `<name>_FILE` (e.g. a Compose secret under /run/secrets)
 * or, when that is unset, from `<name>` itself. The file wins when both are set.
 * Trailing line breaks are removed because secret files usually end with one.
 * Throws when the file cannot be read; callers decide whether that is fatal.
 */
export function readSecretEnv(name: string): string | undefined {
  const file = process.env[`${name}_FILE`];
  if (file) return readFileSync(file, 'utf8').replace(/[\r\n]+$/, '');
  return process.env[name];
}

function readPort(): number | null {
  const port = Number(process.env.DB_PORT || 3306);
  return Number.isInteger(port) && port > 0 ? port : null;
}

/**
 * Pool options from DB_HOST/DB_PORT/DB_NAME/DB_USER and DB_PASSWORD(_FILE), or
 * null when the app is started without a database (local runs without MySQL,
 * unit tests). An unreadable DB_PASSWORD_FILE also yields null: the app still
 * boots and only /api/health/db reports 503.
 * DB_MIGRATION_* belong to the migration script and are intentionally not read here.
 */
export function readDatabaseConfig(): PoolOptions | null {
  const host = process.env.DB_HOST;
  const database = process.env.DB_NAME;
  const user = process.env.DB_USER;
  const port = readPort();
  if (!host || !database || !user || port === null) return null;
  let password: string | undefined;
  try {
    password = readSecretEnv('DB_PASSWORD');
  } catch {
    // Do not log the path or the error: it may reveal where secrets live.
    return null;
  }
  return {
    host,
    port,
    database,
    user,
    password: password ?? '',
    charset: 'utf8mb4_unicode_ci',
    // DATETIME values are written by MySQL (CURRENT_TIMESTAMP) in the server's
    // UTC clock; read and write JS Dates as UTC so they round-trip unchanged.
    timezone: 'Z',
    connectionLimit: 10,
    connectTimeout: 3000,
    enableKeepAlive: true,
  };
}

export const MIGRATION_NOT_CONFIGURED =
  'Migration is not configured: set DB_HOST, DB_NAME and DB_MIGRATION_USER';

/**
 * Single-connection options for src/db/migrate.ts, using the DDL-capable
 * DB_MIGRATION_USER and DB_MIGRATION_PASSWORD(_FILE). Unlike the app config this
 * throws on missing values or an unreadable password file, so the migration
 * fails loudly instead of silently doing nothing.
 */
export function readMigrationConfig(): ConnectionOptions {
  const host = process.env.DB_HOST;
  const database = process.env.DB_NAME;
  const user = process.env.DB_MIGRATION_USER;
  const port = readPort();
  if (!host || !database || !user || port === null)
    throw new Error(MIGRATION_NOT_CONFIGURED);
  let password: string | undefined;
  try {
    password = readSecretEnv('DB_MIGRATION_PASSWORD');
  } catch {
    throw new Error('Cannot read DB_MIGRATION_PASSWORD_FILE');
  }
  return {
    host,
    port,
    database,
    user,
    password: password ?? '',
    charset: 'utf8mb4_unicode_ci',
    timezone: 'Z',
    connectTimeout: 5000,
  };
}
