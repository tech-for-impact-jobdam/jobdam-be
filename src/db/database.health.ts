import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'mysql2/promise';
import { readDatabaseConfig } from './database.config.js';
import { MYSQL_POOL } from './database.tokens.js';

@Injectable()
export class DatabaseHealth {
  constructor(@Inject(MYSQL_POOL) private readonly pool: Pool) {}

  async check(): Promise<void> {
    try {
      if (!readDatabaseConfig()) throw new Error();
      await this.pool.query({ sql: 'SELECT 1', timeout: 2000 });
    } catch {
      // Do not expose hosts, account names or driver errors to API callers.
      throw new ServiceUnavailableException('Database unavailable');
    }
  }
}
