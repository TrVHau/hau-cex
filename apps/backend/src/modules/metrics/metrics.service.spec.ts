import { MetricsService } from './metrics.service';

describe('MetricsService (P3-5 & P4-5 Prometheus Metrics)', () => {
  it('records normalized HTTP request counts, histogram buckets, and Prometheus format', () => {
    const svc = new MetricsService();
    svc.recordHttpRequest(
      'GET',
      '/api/v1/orders/01900000-0000-7000-8000-000000000001',
      200,
      12.5,
    );
    svc.recordHttpRequest('POST', '/api/v1/orders', 422, 4.2);

    const output = svc.renderPrometheus();
    expect(output).toContain('hau_cex_api_http_requests_total 2');
    expect(output).toContain(
      'hau_cex_api_route_requests_total{route="GET /api/v1/orders/:id"} 1',
    );
    expect(output).toContain(
      'hau_cex_api_route_errors_total{route="POST /api/v1/orders"} 1',
    );
    expect(output).toContain('# TYPE hau_cex_api_http_duration_ms histogram');
    expect(output).toContain('hau_cex_api_http_duration_ms_bucket{le="5"} 1');
    expect(output).toContain('hau_cex_api_http_duration_ms_bucket{le="15"} 2');
    expect(output).toContain(
      'hau_cex_api_http_duration_ms_bucket{le="+Inf"} 2',
    );
    expect(output).toContain('hau_cex_api_http_duration_ms_sum 16.70');
    expect(output).toContain('hau_cex_api_http_duration_ms_count 2');
  });

  it('caps tracked routes at MAX_TRACKED_ROUTES by folding extras into OTHER', () => {
    const svc = new MetricsService();
    for (let i = 0; i < 205; i += 1) {
      svc.recordHttpRequest('GET', `/api/v1/scan-${i}`, 404, 1.0);
    }

    const output = svc.renderPrometheus();
    expect(output).toContain('hau_cex_api_http_requests_total 205');
    expect(output).toContain(
      'hau_cex_api_route_requests_total{route="OTHER"} 5',
    );
    expect(output).not.toContain('/api/v1/scan-204');
  });
});
