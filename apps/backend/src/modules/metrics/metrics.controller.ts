import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { MetricsService } from './metrics.service';

@Controller('metrics')
export class MetricsController {
  constructor(private readonly metricsService: MetricsService) {}

  @Get()
  getMetrics(@Res() res: Response): void {
    res
      .status(200)
      .type('text/plain; version=0.0.4; charset=utf-8')
      .send(this.metricsService.renderPrometheus());
  }
}
