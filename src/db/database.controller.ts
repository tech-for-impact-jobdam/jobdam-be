import { Controller, Get } from '@nestjs/common';
import { DatabaseHealth } from './database.health.js';

@Controller('api/health')
export class DatabaseController {
  constructor(private readonly database: DatabaseHealth) {}

  @Get('db')
  async health() {
    await this.database.check();
    return { status: 'ok', service: 'jobdam-be', db: 'ok' };
  }
}
