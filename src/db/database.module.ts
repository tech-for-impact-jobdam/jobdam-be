import {
  Global,
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { drizzle } from 'drizzle-orm/mysql2';
import { createPool, type Pool } from 'mysql2/promise';
import { readDatabaseConfig } from './database.config.js';
import { DatabaseController } from './database.controller.js';
import { DatabaseHealth } from './database.health.js';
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
 * mysql2 pools connect lazily, so the app boots even when DB_* are missing or
 * MySQL is down. Nothing here queries at startup; `/api/health/db` reports state.
 * Without DB_* the pool has no target and any query fails at call time.
 */
@Global()
@Module({
  controllers: [DatabaseController],
  providers: [
    {
      provide: MYSQL_POOL,
      useFactory: (): Pool => createPool(readDatabaseConfig() ?? {}),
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
