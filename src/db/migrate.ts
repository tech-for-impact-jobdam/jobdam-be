/**
 * Applies the SQL migrations in drizzle/ with the migration account.
 *
 *   node dist/db/migrate.js            (Dev: Compose `migrate` service, same image as the app)
 *   pnpm db:migrate                    (local: builds first, reads .env)
 *
 * Reads DB_HOST, DB_PORT, DB_NAME, DB_MIGRATION_USER and DB_MIGRATION_PASSWORD
 * or DB_MIGRATION_PASSWORD_FILE. Exits 0 after printing how many migrations were
 * applied (0 when already up to date) and 1 on any failure.
 */
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/mysql2';
import { migrate } from 'drizzle-orm/mysql2/migrator';
import { createConnection, type Connection } from 'mysql2/promise';
import { shouldSeedTestAccounts } from '../auth/dev-test-phones.js';
import { readMigrationConfig } from './database.config.js';
import * as schema from './schema.js';
import { seedDevJobInterests } from './seed-dev-job-interests.js';
import { seedDevOffers } from './seed-dev-offers.js';
import { seedDevInquiries } from './seed-dev-inquiries.js';
import { seedDevAccounts } from './seed-dev-accounts.js';
import { seedOrgSeniors } from './seed-org-seniors.js';
import { seedDevDemo } from './seed-dev-demo.js';

const MIGRATIONS_TABLE = '__drizzle_migrations';
const TIME_LIMIT_MS = 120_000;

// dist/db/migrate.js -> <root>/drizzle (/app/drizzle in the image), and the same
// for src/db/migrate.ts, so the working directory does not matter.
const migrationsFolder = fileURLToPath(
  new URL('../../drizzle', import.meta.url),
);

async function countApplied(connection: Connection): Promise<number> {
  try {
    const [rows] = await connection.query(
      `SELECT COUNT(*) AS n FROM \`${MIGRATIONS_TABLE}\``,
    );
    return Number((rows as { n: number }[])[0].n);
  } catch (error) {
    // First run: the table is created by migrate().
    if ((error as { code?: string }).code === 'ER_NO_SUCH_TABLE') return 0;
    throw error;
  }
}

/** Error text without passwords, hosts or connection strings. */
function describe(error: unknown): string {
  const e = error as { code?: string; sqlMessage?: string; cause?: unknown };
  // Drizzle wraps driver errors (DrizzleQueryError) and keeps them as cause.
  if (e?.cause && !e.code) return describe(e.cause);
  // MySQL server errors (ER_*) carry a message without credentials, such as
  // "Access denied for user 'jobdam_migrator'@'...' (using password: YES)".
  if (e?.code && e.sqlMessage) return `${e.code}: ${e.sqlMessage}`;
  if (e?.code) return e.code; // network errors: ECONNREFUSED, ETIMEDOUT, ...
  return error instanceof Error ? error.message : 'unknown error';
}

// Set once connected: only then can statements have been partially applied.
let connected = false;

async function run(): Promise<number> {
  const connection = await createConnection(readMigrationConfig());
  connected = true;
  const timer = setTimeout(() => {
    console.error(
      `Migration failed: timed out after ${TIME_LIMIT_MS / 1000}s. ` +
        'Statements may be partially applied; check the database.',
    );
    connection.destroy();
    process.exit(1);
  }, TIME_LIMIT_MS);
  try {
    const before = await countApplied(connection);
    const db = drizzle(connection, { schema, mode: 'default' });
    await migrate(db, {
      migrationsFolder,
      migrationsTable: MIGRATIONS_TABLE,
    });
    if (shouldSeedTestAccounts()) {
      const created = await seedDevAccounts(db);
      await seedDevInquiries(db);
      await seedDevJobInterests(db);
      await seedOrgSeniors(db);
      await seedDevOffers(db);
      await seedDevDemo(db);
      console.log(`Dev login accounts created: ${created}`);
    }
    return (await countApplied(connection)) - before;
  } finally {
    clearTimeout(timer);
    await connection.end().catch(() => connection.destroy());
  }
}

try {
  const applied = await run();
  console.log(`Migrations applied: ${applied}`);
  process.exitCode = 0;
} catch (error) {
  console.error(`Migration failed: ${describe(error)}`);
  if (connected)
    console.error(
      'MySQL commits DDL immediately, so earlier statements may already be applied.',
    );
  process.exitCode = 1;
}
