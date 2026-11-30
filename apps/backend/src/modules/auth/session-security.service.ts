import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import ms, { type StringValue } from 'ms';
import { PrismaService } from '../../core/prisma/prisma.service';
import { UserStatus } from '../../generated/prisma';

const SESSION_REVOKED_PREFIX = 'auth:revoked:session:';
const SESSION_VALID_PREFIX = 'auth:valid:session:';
const USER_LOCKED_PREFIX = 'auth:locked:user:';
const POSITIVE_CACHE_TTL_SEC = 60;

@Injectable()
export class SessionSecurityService {
  private readonly logger = new Logger(SessionSecurityService.name);
  private readonly revocationTtlSec: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    config: ConfigService,
  ) {
    const expiresRaw =
      config.get<StringValue>('JWT_ACCESS_EXPIRES_IN') ?? '15m';
    const msVal = ms(expiresRaw) ?? 15 * 60 * 1000;
    this.revocationTtlSec = Math.max(60, Math.ceil(msVal / 1000));
  }

  async isAccessAllowed(userId: string, sessionId: string): Promise<boolean> {
    if (!userId || !sessionId) return false;

    const revokedKey = `${SESSION_REVOKED_PREFIX}${sessionId}`;
    const validKey = `${SESSION_VALID_PREFIX}${sessionId}`;
    const lockedKey = `${USER_LOCKED_PREFIX}${userId}`;

    try {
      const [revoked, locked, cachedValid] = await this.redis.mget(
        revokedKey,
        lockedKey,
        validKey,
      );
      if (revoked || locked) return false;
      if (cachedValid === '1') return true;
    } catch (err) {
      this.logger.warn(
        'Redis session cache check failed, falling back to DB',
        err,
      );
    }

    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: {
        userId: true,
        revokedAt: true,
        expiresAt: true,
        user: { select: { status: true } },
      },
    });

    if (
      !session ||
      session.userId !== userId ||
      session.revokedAt !== null ||
      session.expiresAt < new Date() ||
      session.user.status === UserStatus.LOCKED
    ) {
      return false;
    }

    try {
      await this.redis.set(validKey, '1', 'EX', POSITIVE_CACHE_TTL_SEC);
    } catch {
      // non-fatal cache write failure
    }

    return true;
  }

  async markSessionRevoked(sessionId: string): Promise<void> {
    if (!sessionId) return;
    try {
      const pipe = this.redis.pipeline();
      pipe.del(`${SESSION_VALID_PREFIX}${sessionId}`);
      pipe.set(
        `${SESSION_REVOKED_PREFIX}${sessionId}`,
        '1',
        'EX',
        this.revocationTtlSec,
      );
      await pipe.exec();
    } catch (err) {
      this.logger.warn(
        `Failed to mark session ${sessionId} revoked in Redis`,
        err,
      );
    }
  }

  async revokeOtherUserSessions(
    userId: string,
    currentSessionId?: string,
  ): Promise<number> {
    const activeSessions = await this.prisma.session.findMany({
      where: {
        userId,
        revokedAt: null,
        ...(currentSessionId ? { id: { not: currentSessionId } } : {}),
      },
      select: { id: true },
    });

    if (activeSessions.length === 0) return 0;

    const ids = activeSessions.map((s) => s.id);
    await this.prisma.session.updateMany({
      where: { id: { in: ids }, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    await this.markMultipleSessionsRevoked(ids);
    return ids.length;
  }

  async markUserLocked(userId: string, sessionIds: string[]): Promise<void> {
    try {
      const pipe = this.redis.pipeline();
      pipe.set(
        `${USER_LOCKED_PREFIX}${userId}`,
        '1',
        'EX',
        this.revocationTtlSec,
      );
      for (const sid of sessionIds) {
        pipe.del(`${SESSION_VALID_PREFIX}${sid}`);
        pipe.set(
          `${SESSION_REVOKED_PREFIX}${sid}`,
          '1',
          'EX',
          this.revocationTtlSec,
        );
      }
      await pipe.exec();
    } catch (err) {
      this.logger.warn(`Failed to mark user ${userId} locked in Redis`, err);
    }
  }

  async clearUserLocked(userId: string): Promise<void> {
    try {
      await this.redis.del(`${USER_LOCKED_PREFIX}${userId}`);
    } catch (err) {
      this.logger.warn(`Failed to clear locked flag for user ${userId}`, err);
    }
  }

  private async markMultipleSessionsRevoked(
    sessionIds: string[],
  ): Promise<void> {
    if (sessionIds.length === 0) return;
    try {
      const pipe = this.redis.pipeline();
      for (const sid of sessionIds) {
        pipe.del(`${SESSION_VALID_PREFIX}${sid}`);
        pipe.set(
          `${SESSION_REVOKED_PREFIX}${sid}`,
          '1',
          'EX',
          this.revocationTtlSec,
        );
      }
      await pipe.exec();
    } catch (err) {
      this.logger.warn('Failed to mark revoked sessions in Redis', err);
    }
  }
}
