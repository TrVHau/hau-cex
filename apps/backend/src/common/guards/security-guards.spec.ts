import {
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Redis } from 'ioredis';
import { ApiKeyPermission, UserRole } from '../../generated/prisma';
import { RedisRateLimitGuard } from './redis-rate-limit.guard';
import { AuthApiKeysService } from '../../modules/auth/services/auth-api-keys.service';
import { JwtOrApiKeyGuard } from '../../modules/auth/guards/jwt-or-api-key.guard';

jest.mock('uuid', () => ({
  v7: () => '00000000-0000-7000-8000-000000000001',
}));

describe('Security Guards — JwtOrApiKeyGuard & RedisRateLimitGuard (P1-5 & P1-6)', () => {
  function mockHttpContext(
    headers: Record<string, string>,
    extraReq: Record<string, unknown> = {},
  ): {
    context: ExecutionContext;
    req: Record<string, unknown>;
    resHeaders: Record<string, string>;
  } {
    const req: Record<string, unknown> = {
      headers,
      method: 'POST',
      path: '/api/v1/orders',
      baseUrl: '/api/v1/orders',
      route: { path: '' },
      ip: '127.0.0.1',
      ...extraReq,
    };
    const resHeaders: Record<string, string> = {};
    const res = {
      setHeader: (k: string, v: string) => {
        resHeaders[k] = v;
      },
    };
    const context = {
      getType: () => 'http',
      getHandler: () => () => undefined,
      getClass: () => class TestController {},
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: () => res,
      }),
    } as unknown as ExecutionContext;
    return { context, req, resHeaders };
  }

  it('enforces READ vs TRADE permissions for X-API-KEY in JwtOrApiKeyGuard', async () => {
    const authenticateRawKey = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        user: {
          userId: 'u1',
          email: 'bot@haucex.com',
          role: UserRole.USER,
          sessionId: 'apikey:k1',
        },
        permissions: ApiKeyPermission.READ,
      })
      .mockResolvedValueOnce({
        user: {
          userId: 'u1',
          email: 'bot@haucex.com',
          role: UserRole.USER,
          sessionId: 'apikey:k2',
        },
        permissions: ApiKeyPermission.TRADE,
      });

    const getAllAndOverride = jest.fn().mockReturnValue(ApiKeyPermission.TRADE);

    const guard = new JwtOrApiKeyGuard(
      { getAllAndOverride } as unknown as Reflector,
      { authenticateRawKey } as unknown as AuthApiKeysService,
    );

    const invalidCtx = mockHttpContext({ 'x-api-key': 'hau_invalid' });
    await expect(guard.canActivate(invalidCtx.context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    const readKeyCtx = mockHttpContext({ 'x-api-key': 'hau_readonly' });
    await expect(guard.canActivate(readKeyCtx.context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    const tradeKeyCtx = mockHttpContext({ 'x-api-key': 'hau_trade' });
    await expect(guard.canActivate(tradeKeyCtx.context)).resolves.toBe(true);
    expect(tradeKeyCtx.req['user']).toEqual({
      userId: 'u1',
      email: 'bot@haucex.com',
      role: UserRole.USER,
      sessionId: 'apikey:k2',
    });
  });

  it('tracks counters per key in RedisRateLimitGuard and throws 429 when limit exceeded', async () => {
    const counts = new Map<string, number>();
    const incr = jest.fn((key: string) => {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return Promise.resolve(next);
    });
    const expire = jest.fn().mockResolvedValue(1);
    const ttl = jest.fn().mockResolvedValue(42);

    const reflector = {
      getAllAndOverride: jest
        .fn()
        .mockReturnValueOnce(false)
        .mockReturnValueOnce({ limit: 2, windowSeconds: 60, keyBy: 'ip' })
        .mockReturnValueOnce(false)
        .mockReturnValueOnce({ limit: 2, windowSeconds: 60, keyBy: 'ip' })
        .mockReturnValueOnce(false)
        .mockReturnValueOnce({ limit: 2, windowSeconds: 60, keyBy: 'ip' }),
    } as unknown as Reflector;

    const guard = new RedisRateLimitGuard(reflector, {
      incr,
      expire,
      ttl,
    } as unknown as Redis);

    const first = mockHttpContext({});
    await expect(guard.canActivate(first.context)).resolves.toBe(true);
    expect(first.resHeaders['X-RateLimit-Remaining']).toBe('1');
    expect(expire).toHaveBeenCalledTimes(1);

    const second = mockHttpContext({});
    await expect(guard.canActivate(second.context)).resolves.toBe(true);
    expect(second.resHeaders['X-RateLimit-Remaining']).toBe('0');

    const third = mockHttpContext({});
    await expect(guard.canActivate(third.context)).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
    } as Partial<HttpException>);
    expect(third.resHeaders['Retry-After']).toBe('42');
  });

  it('resolves consistent u:<userId> subject in RedisRateLimitGuard across Bearer token casing and rotations', async () => {
    const origSecret = process.env['JWT_ACCESS_SECRET'];
    process.env['JWT_ACCESS_SECRET'] = 'test-rate-limit-secret';
    try {
      const jwt = new JwtService({ secret: 'test-rate-limit-secret' });
      const tokenA = jwt.sign({ sub: 'user-abc', type: 'access' });
      const tokenB = jwt.sign({ sub: 'user-abc', type: 'access' });

      const seenKeys: string[] = [];
      const redis = {
        eval: jest.fn((_lua: string, _numKeys: number, key: string) => {
          seenKeys.push(key);
          return Promise.resolve(1);
        }),
        ttl: jest.fn().mockResolvedValue(10),
      } as unknown as Redis;

      const reflector = {
        getAllAndOverride: jest
          .fn()
          .mockReturnValueOnce(false)
          .mockReturnValueOnce({ limit: 5, windowSeconds: 60, keyBy: 'user' })
          .mockReturnValueOnce(false)
          .mockReturnValueOnce({ limit: 5, windowSeconds: 60, keyBy: 'user' }),
      } as unknown as Reflector;

      const guard = new RedisRateLimitGuard(reflector, redis);
      const req1 = mockHttpContext({ authorization: `bearer  ${tokenA}` });
      const req2 = mockHttpContext({ authorization: `Bearer ${tokenB}` });

      await expect(guard.canActivate(req1.context)).resolves.toBe(true);
      await expect(guard.canActivate(req2.context)).resolves.toBe(true);
      expect(seenKeys[0]).toContain(':u:user-abc');
      expect(seenKeys[0]).toBe(seenKeys[1]);
    } finally {
      process.env['JWT_ACCESS_SECRET'] = origSecret;
    }
  });
});
