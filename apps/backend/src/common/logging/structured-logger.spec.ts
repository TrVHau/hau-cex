import { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { ResponseInterceptor } from '../interceptors/response.interceptor';
import {
  getRequestId,
  resolveRequestId,
  runWithRequestContext,
} from './request-context';
import { StructuredLoggerService } from './structured-logger.service';

describe('StructuredLoggerService & RequestContext (P4-3A)', () => {
  it('resolveRequestId preserves valid X-Request-Id and rejects unsafe headers', () => {
    expect(resolveRequestId('req-abc_123.45')).toBe('req-abc_123.45');
    const bad = resolveRequestId('bad\r\nid with spaces');
    expect(bad).not.toContain('\r');
    expect(bad).not.toContain(' ');
    expect(bad.length).toBeGreaterThanOrEqual(8);
  });

  it('AsyncLocalStorage preserves requestId across awaits and ResponseInterceptor reuses it', async () => {
    const interceptor = new ResponseInterceptor<{ ok: boolean }>();
    const context = {} as ExecutionContext;
    const next: CallHandler = { handle: () => of({ ok: true }) };

    const result = await runWithRequestContext(
      { requestId: 'req-trace-001', method: 'GET', path: '/api/v1/health' },
      async () => {
        await Promise.resolve();
        expect(getRequestId()).toBe('req-trace-001');
        return lastValueFrom(interceptor.intercept(context, next));
      },
    );

    expect(result).toEqual({
      data: { ok: true },
      requestId: 'req-trace-001',
    });
  });

  it('StructuredLoggerService emits single-line JSON with service and requestId', () => {
    const logger = new StructuredLoggerService({
      service: 'api',
      logFormat: 'json',
    });
    const stdoutSpy = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);

    try {
      runWithRequestContext({ requestId: 'req-json-999' }, () => {
        logger.log('Order accepted', 'OrdersService');
      });

      expect(stdoutSpy).toHaveBeenCalled();
      const rawLine = String(stdoutSpy.mock.calls[0]?.[0] ?? '');
      const parsed = JSON.parse(rawLine.trim()) as Record<string, unknown>;
      expect(parsed.level).toBe('log');
      expect(parsed.service).toBe('api');
      expect(parsed.requestId).toBe('req-json-999');
      expect(parsed.context).toBe('OrdersService');
      expect(parsed.message).toBe('Order accepted');
    } finally {
      stdoutSpy.mockRestore();
    }
  });
});
