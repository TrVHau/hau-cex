import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { Redis } from 'ioredis';
import {
  RATE_LIMIT_KEY,
  SKIP_RATE_LIMIT_KEY,
  type RateLimitOptions,
} from '../decorators/rate-limit.decorator';
import { extractBearerToken } from '../helpers';

const DEFAULT_RATE_LIMIT: RateLimitOptions = {
  limit: 600,
  windowSeconds: 60,
  keyBy: 'ip',
};

const RATE_LIMIT_LUA = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
elseif redis.call('TTL', KEYS[1]) == -1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return c
`;

@Injectable()
export class RedisRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RedisRateLimitGuard.name);
  private readonly fallbackJwtService = new JwtService();

  constructor(
    private readonly reflector: Reflector,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    @Optional() private readonly jwtService?: JwtService,
    @Optional() private readonly configService?: ConfigService,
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
      let count: number;
      if (typeof this.redis.eval === 'function') {
        count = Number(
          await this.redis.eval(
            RATE_LIMIT_LUA,
            1,
            redisKey,
            String(opts.windowSeconds),
          ),
        );
      } else {
        count = await this.redis.incr(redisKey);
        if (count === 1) {
          await this.redis.expire(redisKey, opts.windowSeconds);
        }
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
      const token = extractBearerToken(req.headers['authorization']);
      if (token) {
        const secret =
          this.configService?.get<string>('JWT_ACCESS_SECRET') ??
          process.env['JWT_ACCESS_SECRET'];
        if (secret) {
          try {
            const payload = (
              this.jwtService ?? this.fallbackJwtService
            ).verify<{ sub?: string }>(token, { secret });
            if (typeof payload.sub === 'string' && payload.sub) {
              return `u:${payload.sub}`;
            }
          } catch {
            // Fall through to normalized token digest
          }
        }
        const digest = createHash('sha256')
          .update(`bearer:${token}`)
          .digest('hex')
          .slice(0, 16);
        return `cred:${digest}`;
      }
      const apiKey =
        typeof req.headers['x-api-key'] === 'string'
          ? req.headers['x-api-key'].trim()
          : '';
      if (apiKey) {
        const digest = createHash('sha256')
          .update(`apikey:${apiKey}`)
          .digest('hex')
          .slice(0, 16);
        return `cred:${digest}`;
      }
    }
    return `ip:${ip}`;
  }
}
