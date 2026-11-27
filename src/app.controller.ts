import { Controller, Get } from '@nestjs/common';
import { ApiIncludeEndpoint, ApiOperation } from '@nestjs/swagger';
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
  getHealth() {
    return { status: 'ok', service: 'jobdam-be' };
  }
}
