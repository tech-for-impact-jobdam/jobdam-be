import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'mysql2/promise';
import { MYSQL_POOL } from './database.tokens.js';

@Injectable()
export class DatabaseHealth {
  constructor(@Inject(MYSQL_POOL) private readonly pool: Pool) {}

  /**
   * Uses the same pool as the app, so the result reflects the configuration
   * read at boot. An unconfigured pool rejects without any network access.
   */
  async check(): Promise<void> {
    try {
      await this.pool.query({ sql: 'SELECT 1', timeout: 2000 });
    } catch {
      // Do not expose hosts, account names or driver errors to API callers.
      throw new ServiceUnavailableException('Database unavailable');
    }
  }
}
