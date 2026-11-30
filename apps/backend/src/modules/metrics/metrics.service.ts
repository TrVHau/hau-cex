import { Injectable } from '@nestjs/common';

interface RouteCounter {
  count: number;
  errorCount: number;
  totalDurationMs: number;
}

@Injectable()
export class MetricsService {
  private readonly startedAtMs = Date.now();
  private readonly routes = new Map<string, RouteCounter>();
  private totalRequests = 0;

  recordHttpRequest(
    method: string,
    path: string,
    statusCode: number,
    durationMs: number,
  ): void {
    this.totalRequests += 1;
    const normalizedPath = path
      .replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
        ':id',
      )
      .split('?')[0];
    const key = `${method.toUpperCase()} ${normalizedPath}`;
    const current = this.routes.get(key) ?? {
      count: 0,
      errorCount: 0,
      totalDurationMs: 0,
    };
    current.count += 1;
    if (statusCode >= 400) current.errorCount += 1;
    current.totalDurationMs += durationMs;
    this.routes.set(key, current);
  }

  renderPrometheus(): string {
    const mem = process.memoryUsage();
    const uptimeSec = ((Date.now() - this.startedAtMs) / 1000).toFixed(2);
    const lines: string[] = [
      '# HELP hau_cex_api_uptime_seconds API process uptime in seconds',
      '# TYPE hau_cex_api_uptime_seconds gauge',
      `hau_cex_api_uptime_seconds ${uptimeSec}`,
      '# HELP hau_cex_api_process_rss_bytes Resident set size in bytes',
      '# TYPE hau_cex_api_process_rss_bytes gauge',
      `hau_cex_api_process_rss_bytes ${mem.rss}`,
      '# HELP hau_cex_api_nodejs_heap_used_bytes NodeJS heap used in bytes',
      '# TYPE hau_cex_api_nodejs_heap_used_bytes gauge',
      `hau_cex_api_nodejs_heap_used_bytes ${mem.heapUsed}`,
      '# HELP hau_cex_api_http_requests_total Total HTTP requests handled by API',
      '# TYPE hau_cex_api_http_requests_total counter',
      `hau_cex_api_http_requests_total ${this.totalRequests}`,
      '# HELP hau_cex_api_route_requests_total Requests grouped by normalized route',
      '# TYPE hau_cex_api_route_requests_total counter',
    ];

    for (const [route, stat] of this.routes.entries()) {
      const safeRoute = route.replace(/"/g, '\\"');
      lines.push(
        `hau_cex_api_route_requests_total{route="${safeRoute}"} ${stat.count}`,
      );
      lines.push(
        `hau_cex_api_route_errors_total{route="${safeRoute}"} ${stat.errorCount}`,
      );
      lines.push(
        `hau_cex_api_route_duration_ms_sum{route="${safeRoute}"} ${stat.totalDurationMs.toFixed(2)}`,
      );
    }

    return lines.join('\n') + '\n';
  }
}
