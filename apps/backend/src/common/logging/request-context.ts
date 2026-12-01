import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AsyncLocalStorage } from 'node:async_hooks';
import { v7 as uuidv7 } from 'uuid';

export interface RequestContextStore {
  requestId: string;
  method?: string;
  path?: string;
}

const SAFE_REQUEST_ID_REGEX = /^[A-Za-z0-9._-]{8,64}$/;
const httpLogger = new Logger('HTTP');

export const requestContextStorage =
  new AsyncLocalStorage<RequestContextStore>();

export function getRequestContext(): RequestContextStore | undefined {
  return requestContextStorage.getStore();
}

export function getRequestId(): string | undefined {
  return requestContextStorage.getStore()?.requestId;
}

export function resolveRequestId(rawHeader?: string | string[]): string {
  const candidate = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (candidate) {
    const trimmed = candidate.trim();
    if (SAFE_REQUEST_ID_REGEX.test(trimmed)) {
      return trimmed;
    }
  }
  return uuidv7();
}

export function runWithRequestContext<T>(
  store: RequestContextStore,
  fn: () => T,
): T {
  return requestContextStorage.run(store, fn);
}

/**
 * Attaches `X-Request-Id` to every incoming HTTP request, binds an AsyncLocalStorage
 * context across the downstream NestJS lifecycle, and logs an access summary.
 */
export function requestContextMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const requestId = resolveRequestId(req.headers['x-request-id']);
  const startNs = process.hrtime.bigint();
  const path = req.originalUrl || req.url;

  res.setHeader('X-Request-Id', requestId);

  requestContextStorage.run({ requestId, method: req.method, path }, () => {
    res.on('finish', () => {
      if (process.env['NODE_ENV'] === 'test') {
        return;
      }
      const durationMs =
        Math.round(
          (Number(process.hrtime.bigint() - startNs) / 1_000_000) * 100,
        ) / 100;
      const summary = `${req.method} ${path} ${res.statusCode} (${durationMs}ms)`;
      if (res.statusCode >= 500) {
        httpLogger.error(summary);
      } else if (res.statusCode >= 400) {
        httpLogger.warn(summary);
      } else {
        httpLogger.log(summary);
      }
    });
    next();
  });
}
