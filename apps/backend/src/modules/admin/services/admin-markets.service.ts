import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { Prisma, TradingPairStatus } from '../../../generated/prisma';
import {
  enqueueEngineCommandOutboxEvent,
  enqueueOpenMarketCommand,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { CreateMarketDto, UpdateMarketDto } from '../dto/admin-market.dto';
import {
  buildMarketUpdateData,
  toAdminMarketItem,
  validateMarketFeeAndNotional,
} from '../helpers/admin-market.helper';
import { AdminMarketItem } from '../types';
import { AdminAuditService } from './admin-audit.service';

@Injectable()
export class AdminMarketsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly audit?: AdminAuditService,
  ) {}

  /** Liệt kê tất cả trading pairs kèm thông tin cấu hình */
  async listMarkets(): Promise<AdminMarketItem[]> {
    const pairs = await this.prisma.tradingPair.findMany({
      include: {
        baseAsset: { select: { symbol: true } },
        quoteAsset: { select: { symbol: true } },
      },
      orderBy: { symbol: 'asc' },
    });

    return pairs.map((p) => toAdminMarketItem(p));
  }

  /** Niêm yết cặp giao dịch mới + tạo Postgres sequence + gửi OpenMarket tới Matching Engine */
  async createMarket(
    dto: CreateMarketDto,
    adminUserId?: string,
  ): Promise<AdminMarketItem> {
    const baseSym = dto.baseAssetSymbol.trim().toUpperCase();
    const quoteSym = dto.quoteAssetSymbol.trim().toUpperCase();
    if (baseSym === quoteSym) {
      throw new BadRequestException(
        'Base asset and quote asset must be different',
      );
    }

    const tickSize = new Prisma.Decimal(dto.tickSize);
    const stepSize = new Prisma.Decimal(dto.stepSize);
    const minQuantity = new Prisma.Decimal(dto.minQuantity);
    const minNotional = new Prisma.Decimal(dto.minNotional ?? '1');
    const makerFeeRate = new Prisma.Decimal(dto.makerFeeRate ?? '0.001');
    const takerFeeRate = new Prisma.Decimal(dto.takerFeeRate ?? '0.001');

    if (tickSize.lte(0) || stepSize.lte(0) || minQuantity.lte(0)) {
      throw new BadRequestException(
        'tickSize, stepSize, and minQuantity must be greater than zero',
      );
    }
    validateMarketFeeAndNotional({
      minNotional,
      makerFeeRate,
      takerFeeRate,
    });

    const created = await this.prisma.$transaction(
      async (tx) => {
        const [baseAsset, quoteAsset] = await Promise.all([
          tx.asset.findUnique({ where: { symbol: baseSym } }),
          tx.asset.findUnique({ where: { symbol: quoteSym } }),
        ]);
        if (!baseAsset) {
          throw new NotFoundException(`Base asset ${baseSym} not found`);
        }
        if (!quoteAsset) {
          throw new NotFoundException(`Quote asset ${quoteSym} not found`);
        }

        const symbol = `${baseSym}_${quoteSym}`;
        const duplicate = await tx.tradingPair.findFirst({
          where: {
            OR: [
              { symbol },
              { baseAssetId: baseAsset.id, quoteAssetId: quoteAsset.id },
            ],
          },
        });
        if (duplicate) {
          throw new ConflictException(`Trading pair ${symbol} already exists`);
        }

        const pairId = uuidv7();
        const sanitizedId = pairId.replace(/-/g, '_');
        if (!/^[a-f0-9_]+$/i.test(sanitizedId)) {
          throw new BadRequestException('Invalid pair ID format');
        }

        const pair = await tx.tradingPair.create({
          data: {
            id: pairId,
            symbol,
            baseAssetId: baseAsset.id,
            quoteAssetId: quoteAsset.id,
            pricePrecision: dto.pricePrecision ?? 2,
            quantityPrecision: dto.quantityPrecision ?? 6,
            tickSize,
            stepSize,
            minQuantity,
            minNotional,
            makerFeeRate,
            takerFeeRate,
            status: TradingPairStatus.RECOVERING,
          },
          include: {
            baseAsset: { select: { symbol: true } },
            quoteAsset: { select: { symbol: true } },
          },
        });

        await tx.$executeRawUnsafe(
          `CREATE SEQUENCE IF NOT EXISTS order_seq_${sanitizedId} START 1`,
        );
        await tx.$executeRawUnsafe(
          `CREATE SEQUENCE IF NOT EXISTS cmd_seq_${sanitizedId} START 1`,
        );

        await tx.orderSequence.create({
          data: { tradingPairId: pair.id, lastValue: 0n },
        });
        await tx.engineCommandSequence.create({
          data: { tradingPairId: pair.id, lastValue: 0n },
        });

        await enqueueOpenMarketCommand(tx, pair);

        await this.audit?.record(tx, {
          adminUserId,
          action: 'MARKET_CREATED',
          targetType: 'TRADING_PAIR',
          targetId: pair.id,
          after: toAdminMarketItem(pair) as unknown as Record<string, unknown>,
        });

        return pair;
      },
      { timeout: 15_000 },
    );

    return toAdminMarketItem(created);
  }

  /** Cập nhật phí giao dịch và hạn mức cặp giao dịch */
  async updateMarket(
    marketId: string,
    dto: UpdateMarketDto,
    adminUserId?: string,
  ): Promise<AdminMarketItem> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.tradingPair.findUnique({
        where: { id: marketId },
        include: {
          baseAsset: { select: { symbol: true } },
          quoteAsset: { select: { symbol: true } },
        },
      });
      if (!existing) {
        throw new NotFoundException(`Market ${marketId} not found`);
      }

      const data = buildMarketUpdateData(existing, dto);

      const saved = await tx.tradingPair.update({
        where: { id: marketId },
        data,
        include: {
          baseAsset: { select: { symbol: true } },
          quoteAsset: { select: { symbol: true } },
        },
      });

      await this.audit?.record(tx, {
        adminUserId,
        action: 'MARKET_UPDATED',
        targetType: 'TRADING_PAIR',
        targetId: saved.id,
        before: toAdminMarketItem(existing) as unknown as Record<
          string,
          unknown
        >,
        after: toAdminMarketItem(saved) as unknown as Record<string, unknown>,
      });

      return saved;
    });

    return toAdminMarketItem(updated);
  }

  /** Ghi outbox OpenMarket command để Matching Engine mở lại market đang SUSPENDED */
  async openMarket(
    marketId: string,
    adminUserId?: string,
  ): Promise<{ status: string }> {
    await this.prisma.$transaction(
      async (tx) => {
        const pair = await tx.tradingPair.findUnique({
          where: { id: marketId },
        });

        if (!pair) {
          throw new NotFoundException(`Market ${marketId} not found`);
        }
        if (pair.status !== TradingPairStatus.SUSPENDED) {
          throw new ConflictException(
            `Market must be SUSPENDED to open, current status: ${pair.status}`,
          );
        }

        const pendingOpen = await tx.outboxEvent.findFirst({
          where: {
            messageType: 'OpenMarket',
            partitionKey: pair.id,
            status: 'PENDING',
          },
          select: { id: true },
        });

        if (pendingOpen) {
          throw new ConflictException(
            'An OpenMarket command is already pending for this market',
          );
        }

        await tx.tradingPair.update({
          where: { id: pair.id },
          data: { status: TradingPairStatus.RECOVERING },
        });

        await enqueueOpenMarketCommand(tx, pair);

        await this.audit?.record(tx, {
          adminUserId,
          action: 'MARKET_OPENED',
          targetType: 'TRADING_PAIR',
          targetId: pair.id,
          before: { status: pair.status },
          after: { status: TradingPairStatus.RECOVERING },
        });
      },
      { timeout: 10_000 },
    );

    return { status: TradingPairStatus.RECOVERING };
  }

  /** Set DB SUSPENDED và ghi outbox SuspendMarket trong cùng transaction */
  async suspendMarket(
    marketId: string,
    reason?: string,
    adminUserId?: string,
  ): Promise<{ status: string }> {
    await this.prisma.$transaction(
      async (tx) => {
        const pair = await tx.tradingPair.findUnique({
          where: { id: marketId },
        });

        if (!pair) {
          throw new NotFoundException(`Market ${marketId} not found`);
        }
        if (pair.status !== TradingPairStatus.READY) {
          throw new ConflictException(
            `Market must be READY to suspend, current status: ${pair.status}`,
          );
        }

        await tx.tradingPair.update({
          where: { id: marketId },
          data: { status: TradingPairStatus.SUSPENDED },
        });

        await enqueueEngineCommandOutboxEvent(tx, {
          messageType: 'SuspendMarket',
          tradingPairId: pair.id,
          payload: {
            tradingPairId: pair.id,
            market: pair.symbol,
            reason: reason ?? 'Admin suspended',
            suspendedAt: new Date().toISOString(),
          },
        });

        await this.audit?.record(tx, {
          adminUserId,
          action: 'MARKET_SUSPENDED',
          targetType: 'TRADING_PAIR',
          targetId: pair.id,
          before: { status: pair.status },
          after: { status: TradingPairStatus.SUSPENDED },
          reason: reason ?? null,
        });
      },
      { timeout: 10_000 },
    );

    return { status: 'SUSPENDED' };
  }
}
