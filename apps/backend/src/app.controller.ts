import { Controller, Get } from '@nestjs/common';
import { AppService, HealthStatus } from './app.service';
import { SkipRateLimit } from './common';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('health')
  @SkipRateLimit()
  async healthCheck(): Promise<HealthStatus> {
    return this.appService.healthCheck();
  }
}
