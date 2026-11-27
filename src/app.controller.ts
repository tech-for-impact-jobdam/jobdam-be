import { Controller, Get } from '@nestjs/common';
import {
  ApiIncludeEndpoint,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { AppService } from './app.service.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('api/health')
  @ApiIncludeEndpoint()
  @ApiOperation({ summary: 'JOB담 BE 서버 상태 확인' })
  @ApiOkResponse({
    description: '서버가 요청에 응답했습니다.',
    schema: {
      type: 'object',
      required: ['status', 'service'],
      properties: { status: { type: 'string' }, service: { type: 'string' } },
      example: { status: 'ok', service: 'jobdam-be' },
    },
  })
  getHealth() {
    return { status: 'ok', service: 'jobdam-be' };
  }
}
