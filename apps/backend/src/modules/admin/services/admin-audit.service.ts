import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  buildCursorWhere,
  buildPaginatedResult,
  PaginatedResponseDto,
  PrismaTx,
} from '../../../common';
import { AdminAuditQueryDto } from '../dto/admin-audit-query.dto';
import { AdminAuditLogItem } from '../types';

export interface RecordAuditParams {
  adminUserId?: string;
  action: string;
  targetType: string;
  targetId: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
}

@Injectable()
export class AdminAuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    txOrPrisma: PrismaService | PrismaTx,
    params: RecordAuditParams,
  ): Promise<void> {
    if (!params.adminUserId) return;
    await txOrPrisma.adminAuditLog.create({
      data: {
        adminUserId: params.adminUserId,
        action: params.action,
        targetType: params.targetType,
        targetId: params.targetId,
        before: (params.before ?? undefined) as
          Prisma.InputJsonValue | undefined,
        after: (params.after ?? undefined) as Prisma.InputJsonValue | undefined,
        reason: params.reason ?? null,
      },
    });
  }

  async listLogs(
    query: AdminAuditQueryDto,
  ): Promise<PaginatedResponseDto<AdminAuditLogItem>> {
    const { action, targetType, cursor, limit = 25 } = query;
    const cursorFilter = buildCursorWhere(cursor);

    const rows = await this.prisma.adminAuditLog.findMany({
      where: {
        ...(action && { action: action.trim().toUpperCase() }),
        ...(targetType && { targetType: targetType.trim().toUpperCase() }),
        ...(cursorFilter && { OR: cursorFilter.OR }),
      },
      include: {
        admin: { select: { email: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    return buildPaginatedResult(rows, limit, (row) => ({
      id: row.id,
      adminUserId: row.adminUserId,
      adminEmail: row.admin.email,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      before: (row.before as Record<string, unknown> | null) ?? null,
      after: (row.after as Record<string, unknown> | null) ?? null,
      reason: row.reason ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
