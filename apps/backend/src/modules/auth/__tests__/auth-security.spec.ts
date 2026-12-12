import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

jest.mock('uuid', () => ({
  v7: () => '00000000-0000-7000-8000-000000000001',
}));
import * as bcrypt from 'bcrypt';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createHmac } from 'node:crypto';
import { Redis } from 'ioredis';
import type { Socket } from 'socket.io';
import { UserRole, UserStatus } from '../../../generated/prisma';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { MarketGateway } from '../../market/gateways/market.gateway';
import { Auth2faService } from '../services/auth-2fa.service';
import { AuthSettingsService } from '../services/auth-settings.service';
import { ChangePasswordDto } from '../dto/change-password.dto';
import { RegisterDto } from '../dto/register.dto';
import { SessionSecurityService } from '../services/session-security.service';
import {
  decodeBase32,
  encryptTotpSecret,
  generateBase32Secret,
} from '../helpers/totp.helper';

function generateTotp(base32Secret: string, stepOffset = 0): string {
  const secretBuf = decodeBase32(base32Secret);
  const step = Math.floor(Date.now() / 1000 / 30) + stepOffset;
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', secretBuf).update(counterBuf).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binaryCode =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return (binaryCode % 1_000_000).toString().padStart(6, '0');
}

describe('P1 Security — Password Policy, Sessions, 2FA & WS Auth', () => {
  it('enforces >= 8 char strong password complexity on RegisterDto and ChangePasswordDto', async () => {
    const weakCases = [
      'Test@12', // < 8 chars
      'Test@ 1234', // whitespace
      'test@1234', // missing uppercase
      'TEST@1234', // missing lowercase
      'Test@abcd', // missing digit
      'Test12345', // missing special char
    ];

    for (const pwd of weakCases) {
      const reg = plainToInstance(RegisterDto, {
        email: 'user@hau.edu.vn',
        password: pwd,
        confirmPassword: pwd,
      });
      const regErrors = await validate(reg);
      expect(regErrors.length).toBeGreaterThan(0);

      const cp = plainToInstance(ChangePasswordDto, {
        currentPassword: '123456',
        newPassword: pwd,
        confirmPassword: pwd,
      });
      const cpErrors = await validate(cp);
      expect(cpErrors.length).toBeGreaterThan(0);
    }

    const strongReg = plainToInstance(RegisterDto, {
      email: 'user@hau.edu.vn',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    });
    expect(await validate(strongReg)).toHaveLength(0);

    // Existing account with legacy 6-char currentPassword can upgrade to strong newPassword
    const validUpgrade = plainToInstance(ChangePasswordDto, {
      currentPassword: '123456',
      newPassword: 'Strong@123',
      confirmPassword: 'Strong@123',
    });
    expect(await validate(validUpgrade)).toHaveLength(0);
  });

  it('rejects revoked sessions and locked users immediately in SessionSecurityService', async () => {
    const mget = jest
      .fn()
      .mockResolvedValueOnce(['1', null, null])
      .mockResolvedValueOnce([null, '1', null])
      .mockResolvedValueOnce([null, null, null]);
    const set = jest.fn().mockResolvedValue('OK');
    const del = jest.fn().mockResolvedValue(1);
    const pipeline = jest.fn().mockReturnValue({
      del,
      set,
      exec: jest.fn().mockResolvedValue([]),
    });

    const redis = { mget, set, del, pipeline } as unknown as Redis;
    const findUnique = jest.fn().mockResolvedValue({
      userId: 'u1',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      user: { status: UserStatus.ACTIVE },
    });
    const prisma = { session: { findUnique } } as unknown as PrismaService;
    const config = {
      get: jest.fn().mockReturnValue('15m'),
    } as unknown as ConfigService;

    const svc = new SessionSecurityService(prisma, redis, config);

    expect(await svc.isAccessAllowed('u1', 's-revoked')).toBe(false);
    expect(await svc.isAccessAllowed('u-locked', 's1')).toBe(false);
    expect(await svc.isAccessAllowed('u1', 's-active')).toBe(true);
    expect(set).toHaveBeenCalledWith(
      'auth:valid:session:s-active',
      '1',
      'EX',
      60,
    );

    await svc.markSessionRevoked('s-active');
    expect(del).toHaveBeenCalledWith('auth:valid:session:s-active');
    expect(set).toHaveBeenCalledWith(
      'auth:revoked:session:s-active',
      '1',
      'EX',
      900,
    );
  });

  it('requires BOTH valid password and unused TOTP code to disable 2FA and blocks OTP replay', async () => {
    const secret = generateBase32Secret(20);
    const encKey = 'test-enc-key';
    const encrypted = encryptTotpSecret(secret, encKey);
    const passwordHash = await bcrypt.hash('Strong@123', 4);
    const otp = generateTotp(secret, 0);

    const usedSteps = new Set<string>();
    const redisSet = jest.fn((key: string) => {
      if (usedSteps.has(key)) return Promise.resolve(null);
      usedSteps.add(key);
      return Promise.resolve('OK');
    });

    const userUpdate = jest.fn().mockResolvedValue({});
    const prisma = {
      user: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'u1',
          passwordHash,
          twoFactorEnabled: true,
          twoFactorSecret: encrypted,
        }),
        update: userUpdate,
      },
    } as unknown as PrismaService;

    const revokeOtherUserSessions = jest.fn().mockResolvedValue(1);
    const recordNotification = jest.fn().mockResolvedValue(undefined);
    const svc = new Auth2faService(
      prisma,
      { recordNotification } as unknown as AuthSettingsService,
      { revokeOtherUserSessions } as unknown as SessionSecurityService,
      { set: redisSet } as unknown as Redis,
      {
        get: jest.fn().mockReturnValue(encKey),
        getOrThrow: jest.fn().mockReturnValue(encKey),
      } as unknown as ConfigService,
    );

    // Wrong password rejected
    await expect(
      svc.disable2fa(
        'u1',
        { password: 'WrongPassword@1', code: otp },
        'sess-1',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // Correct password + TOTP disables 2FA and revokes other sessions
    await expect(
      svc.disable2fa('u1', { password: 'Strong@123', code: otp }, 'sess-1'),
    ).resolves.toEqual({ twoFactorEnabled: false });
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { twoFactorEnabled: false, twoFactorSecret: null },
    });
    expect(revokeOtherUserSessions).toHaveBeenCalledWith('u1', 'sess-1');

    // Replaying the exact same OTP within 90s window fails
    await expect(
      svc.verifyUserTotpOrThrow('u1', encrypted, otp),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('requires valid 2FA TOTP code in assertUser2faIfEnabled when enabled', async () => {
    const secret = generateBase32Secret(20);
    const encKey = 'test-enc-key';
    const encrypted = encryptTotpSecret(secret, encKey);

    const findUniqueOrThrow = jest
      .fn()
      .mockResolvedValueOnce({ twoFactorEnabled: false, twoFactorSecret: null })
      .mockResolvedValueOnce({
        twoFactorEnabled: true,
        twoFactorSecret: encrypted,
      })
      .mockResolvedValueOnce({
        twoFactorEnabled: true,
        twoFactorSecret: null,
      })
      .mockResolvedValueOnce({
        twoFactorEnabled: true,
        twoFactorSecret: encrypted,
      });

    const svc = new Auth2faService(
      { user: { findUniqueOrThrow } } as unknown as PrismaService,
      { recordNotification: jest.fn() } as unknown as AuthSettingsService,
      {
        revokeOtherUserSessions: jest.fn(),
      } as unknown as SessionSecurityService,
      { set: jest.fn().mockResolvedValue('OK') } as unknown as Redis,
      {
        get: jest.fn().mockReturnValue(encKey),
        getOrThrow: jest.fn().mockReturnValue(encKey),
      } as unknown as ConfigService,
    );

    await expect(svc.assertUser2faIfEnabled('u1')).resolves.toBeUndefined();
    await expect(svc.assertUser2faIfEnabled('u1')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(
      svc.assertUser2faIfEnabled('u1', '123456'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      svc.assertUser2faIfEnabled('u1', generateTotp(secret, 0)),
    ).resolves.toBeUndefined();
  });

  it('authenticates MarketGateway user.subscribe strictly to matching JWT user', async () => {
    const verify = jest.fn().mockReturnValue({
      sub: 'user-a',
      email: 'a@hau.edu.vn',
      role: UserRole.USER,
      sessionId: 'sess-a',
      type: 'access',
    });
    const isAccessAllowed = jest.fn().mockResolvedValue(true);
    const gateway = new MarketGateway(
      { verify } as unknown as JwtService,
      { isAccessAllowed } as unknown as SessionSecurityService,
      {
        getOrThrow: jest.fn().mockReturnValue('access-secret'),
      } as unknown as ConfigService,
    );

    const joinAnon = jest.fn();
    const anonClient = {
      id: 'sock-anon',
      handshake: { auth: {}, headers: {} },
      data: {},
      join: joinAnon,
    } as unknown as Socket;
    await gateway.handleConnection(anonClient);
    const anonRes = await gateway.handleUserSubscribe(anonClient, {
      userId: 'user-a',
    });
    expect(anonRes.event).toBe('error');
    expect(joinAnon).not.toHaveBeenCalled();

    const joinAuth = jest.fn().mockResolvedValue(undefined);
    const authClient = {
      id: 'sock-auth',
      handshake: { auth: { token: 'jwt-token' }, headers: {} },
      data: {},
      join: joinAuth,
    } as unknown as Socket;
    await gateway.handleConnection(authClient);

    const crossRes = await gateway.handleUserSubscribe(authClient, {
      userId: 'user-b',
    });
    expect(crossRes.event).toBe('error');
    expect(joinAuth).not.toHaveBeenCalled();

    const ownRes = await gateway.handleUserSubscribe(authClient, {
      userId: 'user-a',
    });
    expect(ownRes).toEqual({
      event: 'user.subscribed',
      data: { userId: 'user-a' },
    });
    expect(joinAuth).toHaveBeenCalledWith('user:user-a');
  });
});
