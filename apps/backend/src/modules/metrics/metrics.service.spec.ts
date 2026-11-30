import { MetricsService } from './metrics.service';

describe('MetricsService (P3-5 Prometheus Metrics)', () => {
  it('records normalized HTTP request counts and renders Prometheus text format', () => {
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
  });
});
