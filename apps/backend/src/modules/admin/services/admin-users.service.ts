import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { UserRole, UserStatus } from '../../../generated/prisma';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  buildCursorWhere,
  buildPaginatedResult,
  PaginatedResponseDto,
  type PrismaTx,
} from '../../../common';
import { SessionSecurityService } from '../../auth/services/session-security.service';
import { AdminAuditService } from './admin-audit.service';
import { AdminUserItem } from '../types';

@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessionSecurity: SessionSecurityService,
    @Optional() private readonly audit?: AdminAuditService,
  ) {}

  /** Liệt kê tất cả users (loại trừ SYSTEM) theo cursor pagination */
  async listUsers(
    cursor?: string,
    limit = 20,
  ): Promise<PaginatedResponseDto<AdminUserItem>> {
    const cursorFilter = buildCursorWhere(cursor);
    const take = limit + 1;

    const rows = await this.prisma.user.findMany({
      where: {
        role: { not: UserRole.SYSTEM },
        ...(cursorFilter && { OR: cursorFilter.OR }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
        lockedAt: true,
        lockedReason: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });

    return buildPaginatedResult(rows, limit, (u) => ({
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      role: u.role,
      status: u.status,
      lockedAt: u.lockedAt?.toISOString() ?? null,
      lockedReason: u.lockedReason ?? null,
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      createdAt: u.createdAt.toISOString(),
    }));
  }

  private async findUserOrThrow(tx: PrismaTx, userId: string) {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException(`User ${userId} not found`);
    }
    return user;
  }

  /** Lock user và revoke toàn bộ session đang hoạt động trong cùng transaction + Redis */
  async lockUser(
    userId: string,
    reason?: string,
    adminUserId?: string,
  ): Promise<void> {
    const revokedIds = await this.prisma.$transaction(async (tx) => {
      const user = await this.findUserOrThrow(tx, userId);
      if (user.role !== UserRole.USER) {
        throw new ForbiddenException(
          'Only accounts with role USER can be locked',
        );
      }
      if (user.status === UserStatus.LOCKED) {
        throw new ConflictException('User is already locked');
      }

      await tx.user.update({
        where: { id: userId },
        data: {
          status: UserStatus.LOCKED,
          lockedAt: new Date(),
          lockedReason: reason ?? null,
        },
      });

      const activeSessions = await tx.session.findMany({
        where: { userId, revokedAt: null },
        select: { id: true },
      });

      await tx.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await this.audit?.record(tx, {
        adminUserId,
        action: 'USER_LOCKED',
        targetType: 'USER',
        targetId: userId,
        before: { status: user.status },
        after: { status: UserStatus.LOCKED },
        reason: reason ?? null,
      });

      return activeSessions.map((s) => s.id);
    });

    await this.sessionSecurity.markUserLocked(userId, revokedIds);
  }

  /** Unlock tài khoản user đang bị khóa */
  async unlockUser(userId: string, adminUserId?: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const user = await this.findUserOrThrow(tx, userId);
      if (user.status !== UserStatus.LOCKED) {
        throw new ConflictException('User is not locked');
      }

      await tx.user.update({
        where: { id: userId },
        data: {
          status: UserStatus.ACTIVE,
          lockedAt: null,
          lockedReason: null,
        },
      });

      await this.audit?.record(tx, {
        adminUserId,
        action: 'USER_UNLOCKED',
        targetType: 'USER',
        targetId: userId,
        before: { status: user.status },
        after: { status: UserStatus.ACTIVE },
      });
    });

    await this.sessionSecurity.clearUserLocked(userId);
  }
}
