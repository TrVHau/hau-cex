import { Controller, Get, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { MetricsService } from './metrics.service';

@ApiTags('Metrics')
@Controller('metrics')
export class MetricsController {
  constructor(private readonly metricsService: MetricsService) {}

  @Get()
  @ApiOperation({ summary: 'Prometheus text format metrics' })
  getMetrics(@Res() res: Response): void {
    res
      .status(200)
      .type('text/plain; version=0.0.4; charset=utf-8')
      .send(this.metricsService.renderPrometheus());
  }
}
