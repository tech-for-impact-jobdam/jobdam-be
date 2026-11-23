import {
  Global,
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { drizzle } from 'drizzle-orm/mysql2';
import type { Pool } from 'mysql2/promise';
import { readDatabaseConfig } from './database.config.js';
import { DatabaseController } from './database.controller.js';
import { DatabaseHealth } from './database.health.js';
import { createDatabasePool } from './database.pool.js';
import { DRIZZLE, MYSQL_POOL, type Database } from './database.tokens.js';
import * as schema from './schema.js';

@Injectable()
class PoolCloser implements OnApplicationShutdown {
  constructor(@Inject(MYSQL_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown() {
    await this.pool.end();
  }
}

/**
 * The app boots even when DB_* are missing or MySQL is down: the pool connects
 * lazily and nothing here queries at startup; `/api/health/db` reports state.
 * DB_* are read once at boot. Without them every query rejects with
 * DATABASE_NOT_CONFIGURED (see database.pool.ts).
 */
@Global()
@Module({
  controllers: [DatabaseController],
  providers: [
    {
      provide: MYSQL_POOL,
      useFactory: (): Pool => createDatabasePool(readDatabaseConfig()),
    },
    {
      provide: DRIZZLE,
      inject: [MYSQL_POOL],
      useFactory: (pool: Pool): Database =>
        drizzle(pool, { schema, mode: 'default' }),
    },
    PoolCloser,
    DatabaseHealth,
  ],
  exports: [MYSQL_POOL, DRIZZLE, DatabaseHealth],
})
export class DatabaseModule {}
