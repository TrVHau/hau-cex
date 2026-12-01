import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import { getRequestId } from './request-context';

export type LogFormat = 'json' | 'pretty';

export interface StructuredLoggerOptions {
  service: 'api' | 'worker';
  logFormat?: LogFormat;
}

export function resolveLogFormat(): LogFormat {
  const raw = process.env['LOG_FORMAT']?.trim().toLowerCase();
  if (raw === 'json') return 'json';
  if (raw === 'pretty') return 'pretty';
  return process.env['NODE_ENV'] === 'production' ? 'json' : 'pretty';
}

/**
 * NestJS logger supporting single-line structured JSON (`LOG_FORMAT=json`) and
 * readable dev output (`LOG_FORMAT=pretty`), automatically enriching every line
 * with the active AsyncLocalStorage `requestId`.
 */
export class StructuredLoggerService extends ConsoleLogger {
  private readonly serviceName: 'api' | 'worker';

  constructor(options: StructuredLoggerOptions) {
    const format = options.logFormat ?? resolveLogFormat();
    const isJson = format === 'json';
    super({
      json: isJson,
      colors: !isJson,
      compact: isJson,
      timestamp: false,
    });
    this.serviceName = options.service;
  }

  protected override getJsonLogObject(
    message: unknown,
    options: {
      context: string;
      logLevel: LogLevel;
      writeStreamType?: 'stdout' | 'stderr';
      errorStack?: unknown;
    },
  ) {
    const base = super.getJsonLogObject(message, options);
    const requestId = getRequestId();
    return {
      ...base,
      service: this.serviceName,
      ...(requestId ? { requestId } : {}),
    };
  }

  protected override formatContext(context: string): string {
    const requestId = getRequestId();
    const formatted = super.formatContext(context);
    if (!requestId || this.options.json) {
      return formatted;
    }
    const shortId = requestId.slice(0, 8);
    return `[req:${shortId}] ${formatted}`;
  }
}
