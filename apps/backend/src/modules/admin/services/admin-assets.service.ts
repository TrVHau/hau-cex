import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  ConflictException,
} from '@nestjs/common';
import { AssetStatus, Prisma } from '../../../generated/prisma';
import {
  buildCursorWhere,
  buildPaginatedResult,
  formatDecimal,
  PaginatedResponseDto,
  type PrismaTx,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { CreateAssetDto, UpdateAssetDto } from '../dto/admin-asset.dto';
import { AdminAssetItem } from '../types';
import { AdminAuditService } from './admin-audit.service';

function toAdminAssetItem(a: {
  id: string;
  symbol: string;
  name: string;
  decimals: number;
  contractAddress: string | null;
  status: string;
  depositEnabled: boolean;
  tradingEnabled: boolean;
  withdrawalEnabled: boolean;
  withdrawalFee: Prisma.Decimal;
  minWithdrawal: Prisma.Decimal;
  dailyWithdrawalLimit: Prisma.Decimal | null;
  createdAt: Date;
}): AdminAssetItem {
  return {
    id: a.id,
    symbol: a.symbol,
    name: a.name,
    decimals: a.decimals,
    contractAddress: a.contractAddress ?? null,
    status: a.status,
    depositEnabled: a.depositEnabled,
    tradingEnabled: a.tradingEnabled,
    withdrawalEnabled: a.withdrawalEnabled,
    withdrawalFee: formatDecimal(a.withdrawalFee),
    minWithdrawal: formatDecimal(a.minWithdrawal),
    dailyWithdrawalLimit: formatDecimal(a.dailyWithdrawalLimit),
    createdAt: a.createdAt.toISOString(),
  };
}

function validateAssetFeesAndLimits(
  withdrawalFee: Prisma.Decimal,
  minWithdrawal: Prisma.Decimal,
  dailyWithdrawalLimit: Prisma.Decimal | null,
): void {
  if (
    withdrawalFee.lt(0) ||
    minWithdrawal.lt(0) ||
    dailyWithdrawalLimit?.lt(0)
  ) {
    throw new BadRequestException('Fee and limit amounts must be non-negative');
  }
  if (
    dailyWithdrawalLimit &&
    dailyWithdrawalLimit.gt(0) &&
    dailyWithdrawalLimit.lt(minWithdrawal)
  ) {
    throw new BadRequestException(
      'dailyWithdrawalLimit must be greater than or equal to minWithdrawal',
    );
  }
}

@Injectable()
export class AdminAssetsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly audit?: AdminAuditService,
  ) {}

  /** Liệt kê tất cả assets theo cursor pagination */
  async listAssets(
    cursor?: string,
    limit = 20,
  ): Promise<PaginatedResponseDto<AdminAssetItem>> {
    const cursorFilter = buildCursorWhere(cursor);
    const take = limit + 1;

    const rows = await this.prisma.asset.findMany({
      where: cursorFilter ? { OR: cursorFilter.OR } : undefined,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });

    return buildPaginatedResult(rows, limit, (a) => toAdminAssetItem(a));
  }

  /** Thêm mới một Asset */
  async createAsset(
    dto: CreateAssetDto,
    adminUserId?: string,
  ): Promise<AdminAssetItem> {
    const symbol = dto.symbol.trim().toUpperCase();
    const existing = await this.prisma.asset.findUnique({ where: { symbol } });
    if (existing) {
      throw new ConflictException(`Asset ${symbol} already exists`);
    }

    const withdrawalFee = new Prisma.Decimal(dto.withdrawalFee ?? '0');
    const minWithdrawal = new Prisma.Decimal(dto.minWithdrawal ?? '0');
    const dailyLimit =
      dto.dailyWithdrawalLimit !== undefined &&
      dto.dailyWithdrawalLimit !== null
        ? new Prisma.Decimal(dto.dailyWithdrawalLimit)
        : null;
    validateAssetFeesAndLimits(withdrawalFee, minWithdrawal, dailyLimit);

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.asset.create({
        data: {
          symbol,
          name: dto.name.trim(),
          decimals: dto.decimals ?? 8,
          contractAddress: dto.contractAddress?.trim().toLowerCase() ?? null,
          status: AssetStatus.ACTIVE,
          depositEnabled: dto.depositEnabled ?? true,
          tradingEnabled: dto.tradingEnabled ?? true,
          withdrawalEnabled: dto.withdrawalEnabled ?? true,
          withdrawalFee,
          minWithdrawal,
          dailyWithdrawalLimit: dailyLimit,
        },
      });
      await this.audit?.record(tx, {
        adminUserId,
        action: 'ASSET_CREATED',
        targetType: 'ASSET',
        targetId: row.id,
        after: toAdminAssetItem(row) as unknown as Record<string, unknown>,
      });
      return row;
    });

    return toAdminAssetItem(created);
  }

  /** Cập nhật cấu hình Asset (contractAddress, flags, phí/hạn mức rút) */
  async updateAsset(
    assetId: string,
    dto: UpdateAssetDto,
    adminUserId?: string,
  ): Promise<AdminAssetItem> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await this.findAssetOrThrow(tx, assetId);

      const data: Prisma.AssetUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name.trim();
      if (dto.contractAddress !== undefined) {
        data.contractAddress = dto.contractAddress
          ? dto.contractAddress.trim().toLowerCase()
          : null;
      }
      if (dto.depositEnabled !== undefined) {
        data.depositEnabled = dto.depositEnabled;
      }
      if (dto.tradingEnabled !== undefined) {
        data.tradingEnabled = dto.tradingEnabled;
      }
      if (dto.withdrawalEnabled !== undefined) {
        data.withdrawalEnabled = dto.withdrawalEnabled;
      }

      let nextWithdrawalFee = existing.withdrawalFee;
      let nextMinWithdrawal = existing.minWithdrawal;
      let nextDailyLimit = existing.dailyWithdrawalLimit;

      if (dto.withdrawalFee !== undefined) {
        nextWithdrawalFee = new Prisma.Decimal(dto.withdrawalFee);
        data.withdrawalFee = nextWithdrawalFee;
      }
      if (dto.minWithdrawal !== undefined) {
        nextMinWithdrawal = new Prisma.Decimal(dto.minWithdrawal);
        data.minWithdrawal = nextMinWithdrawal;
      }
      if (dto.dailyWithdrawalLimit !== undefined) {
        nextDailyLimit = dto.dailyWithdrawalLimit
          ? new Prisma.Decimal(dto.dailyWithdrawalLimit)
          : null;
        data.dailyWithdrawalLimit = nextDailyLimit;
      }

      validateAssetFeesAndLimits(
        nextWithdrawalFee,
        nextMinWithdrawal,
        nextDailyLimit,
      );

      const saved = await tx.asset.update({
        where: { id: assetId },
        data,
      });

      await this.audit?.record(tx, {
        adminUserId,
        action: 'ASSET_UPDATED',
        targetType: 'ASSET',
        targetId: saved.id,
        before: toAdminAssetItem(existing) as unknown as Record<
          string,
          unknown
        >,
        after: toAdminAssetItem(saved) as unknown as Record<string, unknown>,
      });
      return saved;
    });

    return toAdminAssetItem(updated);
  }

  private async findAssetOrThrow(tx: PrismaTx, assetId: string) {
    const asset = await tx.asset.findUnique({ where: { id: assetId } });
    if (!asset) {
      throw new NotFoundException(`Asset ${assetId} not found`);
    }
    return asset;
  }

  private async setAssetStatus(
    assetId: string,
    nextStatus: AssetStatus,
    adminUserId?: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const asset = await this.findAssetOrThrow(tx, assetId);
      if (asset.status === nextStatus) {
        throw new ConflictException(
          `Asset is already ${nextStatus.toLowerCase()}`,
        );
      }

      await tx.asset.update({
        where: { id: assetId },
        data: { status: nextStatus },
      });

      await this.audit?.record(tx, {
        adminUserId,
        action:
          nextStatus === AssetStatus.ACTIVE
            ? 'ASSET_ACTIVATED'
            : 'ASSET_DEACTIVATED',
        targetType: 'ASSET',
        targetId: assetId,
        before: { status: asset.status },
        after: { status: nextStatus },
      });
    });
  }

  /** Kích hoạt asset (ACTIVE) */
  async activateAsset(assetId: string, adminUserId?: string): Promise<void> {
    await this.setAssetStatus(assetId, AssetStatus.ACTIVE, adminUserId);
  }

  /** Vô hiệu hóa asset (INACTIVE) */
  async deactivateAsset(assetId: string, adminUserId?: string): Promise<void> {
    await this.setAssetStatus(assetId, AssetStatus.INACTIVE, adminUserId);
  }
}
