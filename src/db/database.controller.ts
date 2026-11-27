import { Controller, Get } from '@nestjs/common';
import {
  ApiIncludeEndpoint,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import { DatabaseHealth } from './database.health.js';

@Controller('api/health')
export class DatabaseController {
  constructor(private readonly database: DatabaseHealth) {}

  @Get('db')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: 'JOB담 BE의 MySQL 연결 상태 확인' })
  @ApiOkResponse({
    description: '앱 DB 계정으로 `SELECT 1`이 2초 안에 성공했습니다.',
    schema: {
      type: 'object',
      required: ['status', 'service', 'db'],
      properties: {
        status: { type: 'string' },
        service: { type: 'string' },
        db: { type: 'string' },
      },
      example: { status: 'ok', service: 'jobdam-be', db: 'ok' },
    },
  })
  @ApiServiceUnavailableResponse({
    description:
      'DB 연결 정보가 없거나, 연결·쿼리에 실패했거나, 2초 안에 응답이 없습니다.',
    schema: {
      type: 'object',
      required: ['message', 'error', 'statusCode'],
      properties: {
        message: { type: 'string' },
        error: { type: 'string' },
        statusCode: { type: 'integer' },
      },
      example: {
        message: 'Database unavailable',
        error: 'Service Unavailable',
        statusCode: 503,
      },
    },
  })
  async health() {
    await this.database.check();
    return { status: 'ok', service: 'jobdam-be', db: 'ok' };
  }
}
