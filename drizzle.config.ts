import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';

// Reads the BE .env when present. Already-set environment variables win, so CI
// or a shell can override values without editing the file.
if (existsSync('.env')) process.loadEnvFile('.env');

// Migrations run with the DDL-capable migration account. The app itself only
// uses DB_USER/DB_PASSWORD (SELECT/INSERT/UPDATE/DELETE).
export default defineConfig({
  dialect: 'mysql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
  dbCredentials: {
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 3307),
    database: process.env.DB_NAME ?? 'jobdam',
    user: process.env.DB_MIGRATION_USER ?? '',
    password: process.env.DB_MIGRATION_PASSWORD ?? '',
  },
});
