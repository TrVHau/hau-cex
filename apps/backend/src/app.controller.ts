import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppService, HealthStatus } from './app.service';
import { SkipRateLimit } from './common';

@ApiTags('Health')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  @ApiOperation({ summary: 'Service greeting' })
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('health')
  @SkipRateLimit()
  @ApiOperation({
    summary: 'Liveness and dependency health check (DB + Redis)',
  })
  async healthCheck(): Promise<HealthStatus> {
    return this.appService.healthCheck();
  }
}
