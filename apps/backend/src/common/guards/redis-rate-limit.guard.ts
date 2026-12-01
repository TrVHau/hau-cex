import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { Redis } from 'ioredis';
import {
  RATE_LIMIT_KEY,
  SKIP_RATE_LIMIT_KEY,
  type RateLimitOptions,
} from '../decorators/rate-limit.decorator';

const DEFAULT_RATE_LIMIT: RateLimitOptions = {
  limit: 600,
  windowSeconds: 60,
  keyBy: 'ip',
};

@Injectable()
export class RedisRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RedisRateLimitGuard.name);

  constructor(
    private readonly reflector: Reflector,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const skip = this.reflector.getAllAndOverride<boolean>(
      SKIP_RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (skip) return true;

    const opts =
      this.reflector.getAllAndOverride<RateLimitOptions>(RATE_LIMIT_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? DEFAULT_RATE_LIMIT;

    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const routeTag = `${req.method}:${this.getRoutePattern(req)}`;
    const subject = this.resolveSubject(req, opts.keyBy ?? 'ip');
    const redisKey = `rl:${routeTag}:${subject}`;

    try {
      const count = await this.redis.incr(redisKey);
      if (count === 1) {
        await this.redis.expire(redisKey, opts.windowSeconds);
      }

      const remaining = Math.max(0, opts.limit - count);
      res.setHeader('X-RateLimit-Limit', String(opts.limit));
      res.setHeader('X-RateLimit-Remaining', String(remaining));

      if (count > opts.limit) {
        const ttl = await this.redis.ttl(redisKey);
        const retryAfter = ttl > 0 ? ttl : opts.windowSeconds;
        res.setHeader('Retry-After', String(retryAfter));
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            message: 'Too many requests, please try again later',
            retryAfterSeconds: retryAfter,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (err) {
      if (err instanceof HttpException) {
        throw err;
      }
      // Fail-open cleanly if Redis rate limit store has transient errors
      this.logger.warn('Redis rate-limit check failed, allowing request', err);
    }

    return true;
  }

  private getRoutePattern(req: Request): string {
    const route = req.route as { path?: string } | undefined;
    if (route?.path) {
      return `${req.baseUrl ?? ''}${route.path}`;
    }
    return req.path || 'unknown';
  }

  private resolveSubject(req: Request, keyBy: 'ip' | 'user'): string {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    if (keyBy === 'user') {
      const userReq = req as Request & { user?: { userId?: string } };
      if (userReq.user?.userId) {
        return `u:${userReq.user.userId}`;
      }
      const cred =
        (typeof req.headers['authorization'] === 'string' &&
          req.headers['authorization']) ||
        (typeof req.headers['x-api-key'] === 'string' &&
          req.headers['x-api-key']) ||
        '';
      if (cred) {
        const digest = createHash('sha256')
          .update(cred)
          .digest('hex')
          .slice(0, 16);
        return `cred:${digest}`;
      }
    }
    return `ip:${ip}`;
  }
}
