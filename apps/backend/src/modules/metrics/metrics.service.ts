import { Injectable } from '@nestjs/common';

interface RouteCounter {
  count: number;
  errorCount: number;
  totalDurationMs: number;
}

const HTTP_LATENCY_BUCKETS_MS = [5, 15, 50, 100, 250, 500, 1000] as const;
const MAX_TRACKED_ROUTES = 200;

@Injectable()
export class MetricsService {
  private readonly startedAtMs = Date.now();
  private readonly routes = new Map<string, RouteCounter>();
  private readonly httpDurationSlots = new Array<number>(
    HTTP_LATENCY_BUCKETS_MS.length + 1,
  ).fill(0);
  private totalRequests = 0;
  private httpDurationSumMs = 0;

  recordHttpRequest(
    method: string,
    path: string,
    statusCode: number,
    durationMs: number,
  ): void {
    const safeDurationMs = Number.isFinite(durationMs)
      ? Math.max(0, durationMs)
      : 0;
    this.totalRequests += 1;
    this.httpDurationSumMs += safeDurationMs;
    this.observeDurationBucket(safeDurationMs);

    const normalizedPath = path
      .replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
        ':id',
      )
      .split('?')[0];
    let key = `${method.toUpperCase()} ${normalizedPath}`;
    if (!this.routes.has(key) && this.routes.size >= MAX_TRACKED_ROUTES) {
      key = 'OTHER';
    }
    const current = this.routes.get(key) ?? {
      count: 0,
      errorCount: 0,
      totalDurationMs: 0,
    };
    current.count += 1;
    if (statusCode >= 400) current.errorCount += 1;
    current.totalDurationMs += safeDurationMs;
    this.routes.set(key, current);
  }

  private observeDurationBucket(durationMs: number): void {
    for (let i = 0; i < HTTP_LATENCY_BUCKETS_MS.length; i += 1) {
      if (durationMs <= HTTP_LATENCY_BUCKETS_MS[i]) {
        this.httpDurationSlots[i] += 1;
        return;
      }
    }
    this.httpDurationSlots[HTTP_LATENCY_BUCKETS_MS.length] += 1;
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
      '# HELP hau_cex_api_http_duration_ms HTTP request latency distribution in milliseconds',
      '# TYPE hau_cex_api_http_duration_ms histogram',
    ];

    let cumulative = 0;
    for (let i = 0; i < HTTP_LATENCY_BUCKETS_MS.length; i += 1) {
      cumulative += this.httpDurationSlots[i];
      lines.push(
        `hau_cex_api_http_duration_ms_bucket{le="${HTTP_LATENCY_BUCKETS_MS[i]}"} ${cumulative}`,
      );
    }
    cumulative += this.httpDurationSlots[HTTP_LATENCY_BUCKETS_MS.length];
    lines.push(`hau_cex_api_http_duration_ms_bucket{le="+Inf"} ${cumulative}`);
    lines.push(
      `hau_cex_api_http_duration_ms_sum ${this.httpDurationSumMs.toFixed(2)}`,
    );
    lines.push(`hau_cex_api_http_duration_ms_count ${cumulative}`);

    if (this.routes.size > 0) {
      const requestLines: string[] = [
        '# HELP hau_cex_api_route_requests_total Requests grouped by normalized route',
        '# TYPE hau_cex_api_route_requests_total counter',
      ];
      const errorLines: string[] = [
        '# HELP hau_cex_api_route_errors_total HTTP 4xx/5xx responses grouped by normalized route',
        '# TYPE hau_cex_api_route_errors_total counter',
      ];
      const durationSumLines: string[] = [
        '# HELP hau_cex_api_route_duration_ms_sum Total HTTP response duration in ms grouped by route',
        '# TYPE hau_cex_api_route_duration_ms_sum counter',
      ];

      for (const [route, stat] of this.routes.entries()) {
        const safeRoute = route.replace(/"/g, '\\"');
        requestLines.push(
          `hau_cex_api_route_requests_total{route="${safeRoute}"} ${stat.count}`,
        );
        errorLines.push(
          `hau_cex_api_route_errors_total{route="${safeRoute}"} ${stat.errorCount}`,
        );
        durationSumLines.push(
          `hau_cex_api_route_duration_ms_sum{route="${safeRoute}"} ${stat.totalDurationMs.toFixed(2)}`,
        );
      }

      lines.push(...requestLines, ...errorLines, ...durationSumLines);
    }

    return lines.join('\n') + '\n';
  }
}
