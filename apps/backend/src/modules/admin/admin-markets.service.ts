import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma, TradingPair, TradingPairStatus } from '../../generated/prisma';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  enqueueEngineCommandOutboxEvent,
  enqueueOpenMarketCommand,
  formatDecimal,
} from '../../common';
import { v7 as uuidv7 } from 'uuid';
import { AdminAuditService } from './admin-audit.service';
import { CreateMarketDto, UpdateMarketDto } from './dto/admin-market.dto';
import { AdminMarketItem } from './types';

type PairWithSymbols = TradingPair & {
  baseAsset: { symbol: string };
  quoteAsset: { symbol: string };
};

@Injectable()
export class AdminMarketsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly audit?: AdminAuditService,
  ) {}

  private toMarketItem(p: PairWithSymbols): AdminMarketItem {
    return {
      id: p.id,
      symbol: p.symbol,
      baseAsset: p.baseAsset.symbol,
      quoteAsset: p.quoteAsset.symbol,
      pricePrecision: p.pricePrecision,
      quantityPrecision: p.quantityPrecision,
      tickSize: formatDecimal(p.tickSize),
      stepSize: formatDecimal(p.stepSize),
      minQuantity: formatDecimal(p.minQuantity),
      minNotional: formatDecimal(p.minNotional),
      makerFeeRate: formatDecimal(p.makerFeeRate),
      takerFeeRate: formatDecimal(p.takerFeeRate),
      status: p.status,
      createdAt: p.createdAt.toISOString(),
    };
  }

  /** Liệt kê tất cả trading pairs kèm thông tin cấu hình */
  async listMarkets(): Promise<AdminMarketItem[]> {
    const pairs = await this.prisma.tradingPair.findMany({
      include: {
        baseAsset: { select: { symbol: true } },
        quoteAsset: { select: { symbol: true } },
      },
      orderBy: { symbol: 'asc' },
    });

    return pairs.map((p) => this.toMarketItem(p));
  }

  private validateMarketFeeAndNotional(params: {
    minNotional: Prisma.Decimal;
    makerFeeRate: Prisma.Decimal;
    takerFeeRate: Prisma.Decimal;
  }): void {
    const { minNotional, makerFeeRate, takerFeeRate } = params;
    if (minNotional.lt(0)) {
      throw new BadRequestException('minNotional must be non-negative');
    }
    if (
      makerFeeRate.lt(0) ||
      takerFeeRate.lt(0) ||
      makerFeeRate.gt('0.1') ||
      takerFeeRate.gt('0.1')
    ) {
      throw new BadRequestException(
        'Fee rates must be between 0 and 10% (0.1)',
      );
    }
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
    this.validateMarketFeeAndNotional({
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
          after: this.toMarketItem(pair) as unknown as Record<string, unknown>,
        });

        return pair;
      },
      { timeout: 15_000 },
    );

    return this.toMarketItem(created);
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

      const data: Prisma.TradingPairUpdateInput = {};
      if (dto.pricePrecision !== undefined) {
        data.pricePrecision = dto.pricePrecision;
      }
      if (dto.quantityPrecision !== undefined) {
        data.quantityPrecision = dto.quantityPrecision;
      }
      if (dto.minQuantity !== undefined) {
        const minQ = new Prisma.Decimal(dto.minQuantity);
        if (minQ.lte(0)) {
          throw new BadRequestException(
            'minQuantity must be greater than zero',
          );
        }
        data.minQuantity = minQ;
      }
      let nextMinNotional = existing.minNotional;
      let nextMakerFee = existing.makerFeeRate;
      let nextTakerFee = existing.takerFeeRate;

      if (dto.minNotional !== undefined) {
        nextMinNotional = new Prisma.Decimal(dto.minNotional);
        data.minNotional = nextMinNotional;
      }
      if (dto.makerFeeRate !== undefined) {
        nextMakerFee = new Prisma.Decimal(dto.makerFeeRate);
        data.makerFeeRate = nextMakerFee;
      }
      if (dto.takerFeeRate !== undefined) {
        nextTakerFee = new Prisma.Decimal(dto.takerFeeRate);
        data.takerFeeRate = nextTakerFee;
      }

      this.validateMarketFeeAndNotional({
        minNotional: nextMinNotional,
        makerFeeRate: nextMakerFee,
        takerFeeRate: nextTakerFee,
      });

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
        before: this.toMarketItem(existing) as unknown as Record<
          string,
          unknown
        >,
        after: this.toMarketItem(saved) as unknown as Record<string, unknown>,
      });

      return saved;
    });

    return this.toMarketItem(updated);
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
