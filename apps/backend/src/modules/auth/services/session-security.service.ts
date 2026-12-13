import {
  Inject,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import ms, { type StringValue } from 'ms';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { UserStatus } from '../../../generated/prisma';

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

  async revokeSessionById(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.markSessionRevoked(sessionId);
  }

  async getActiveSessions(userId: string, currentSessionId?: string) {
    const sessions = await this.prisma.session.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, createdAt: true, expiresAt: true },
    });

    return sessions.map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      isCurrent: s.id === currentSessionId,
    }));
  }

  async revokeSession(
    userId: string,
    sessionId: string,
  ): Promise<{ message: string }> {
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, userId, revokedAt: null },
    });
    if (!session) {
      throw new UnprocessableEntityException(
        'Session not found or already revoked',
      );
    }
    await this.revokeSessionById(sessionId);
    return { message: 'Session revoked successfully' };
  }

  async revokeAllOtherSessions(
    userId: string,
    currentSessionId: string,
  ): Promise<{ message: string; count: number }> {
    const count = await this.revokeOtherUserSessions(userId, currentSessionId);
    return {
      message: 'All other sessions revoked successfully',
      count,
    };
  }

  async markSessionRevoked(sessionId: string): Promise<void> {
    if (!sessionId) return;
    await this.applyRedisRevocations(
      { sessionIds: [sessionId] },
      `Failed to mark session ${sessionId} revoked in Redis`,
    );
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

    await this.applyRedisRevocations(
      { sessionIds: ids },
      'Failed to mark revoked sessions in Redis',
    );
    return ids.length;
  }

  async markUserLocked(userId: string, sessionIds: string[]): Promise<void> {
    await this.applyRedisRevocations(
      { lockUserId: userId, sessionIds },
      `Failed to mark user ${userId} locked in Redis`,
    );
  }

  async clearUserLocked(userId: string): Promise<void> {
    try {
      await this.redis.del(`${USER_LOCKED_PREFIX}${userId}`);
    } catch (err) {
      this.logger.warn(`Failed to clear locked flag for user ${userId}`, err);
    }
  }

  private async applyRedisRevocations(
    params: { lockUserId?: string; sessionIds: string[] },
    errorMessage: string,
  ): Promise<void> {
    if (!params.lockUserId && params.sessionIds.length === 0) return;
    try {
      const pipe = this.redis.pipeline();
      if (params.lockUserId) {
        pipe.set(
          `${USER_LOCKED_PREFIX}${params.lockUserId}`,
          '1',
          'EX',
          this.revocationTtlSec,
        );
      }
      for (const sid of params.sessionIds) {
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
      this.logger.warn(errorMessage, err);
    }
  }
}
