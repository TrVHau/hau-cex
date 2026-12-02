import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AssetStatus,
  LedgerEntryType,
  NotificationType,
  Prisma,
  WithdrawalStatus,
} from '../../generated/prisma';
import {
  buildWithdrawalUpdatedPayload,
  enqueuePrivateOutboxEvent,
  enqueueWalletSnapshotById,
  formatDecimal,
  InvalidAmountException,
  ReferenceType,
  WalletNotFoundException,
} from '../../common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { Auth2faService } from '../auth/auth-2fa.service';
import { WalletBalanceService } from './wallet-balance.service';
import { CreateWithdrawalDto } from './dto/create-withdrawal.dto';
import { v7 as uuidv7 } from 'uuid';

type WithdrawalWithAsset = Prisma.WithdrawalGetPayload<{
  include: { asset: { select: { symbol: true } } };
}>;

@Injectable()
export class WalletWithdrawalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly walletBalanceService: WalletBalanceService,
    private readonly auth2faService: Auth2faService,
  ) {}

  async getWithdrawals(userId: string) {
    const rows = await this.prisma.withdrawal.findMany({
      where: { userId },
      include: { asset: { select: { symbol: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });

    return rows.map((w) => this.toItem(w));
  }

  async requestWithdrawal(userId: string, dto: CreateWithdrawalDto) {
    const symbol = dto.assetSymbol.trim().toUpperCase();
    const amount = new Prisma.Decimal(dto.amount);
    if (amount.lessThanOrEqualTo(0)) {
      throw new InvalidAmountException();
    }

    const asset = await this.prisma.asset.findUnique({ where: { symbol } });
    if (
      !asset ||
      asset.status !== AssetStatus.ACTIVE ||
      !asset.withdrawalEnabled
    ) {
      throw new BadRequestException(
        `Asset ${symbol} is not available for withdrawal`,
      );
    }
    if (amount.decimalPlaces() > asset.decimals) {
      throw new BadRequestException(
        `Amount exceeds max ${asset.decimals} decimals for ${symbol}`,
      );
    }
    if (asset.minWithdrawal.gt(0) && amount.lt(asset.minWithdrawal)) {
      throw new BadRequestException(
        `Minimum withdrawal amount for ${symbol} is ${formatDecimal(asset.minWithdrawal)}`,
      );
    }

    const fee = asset.withdrawalFee;
    if (amount.lte(fee)) {
      throw new BadRequestException(
        `Withdrawal amount must exceed fee (${formatDecimal(fee)} ${symbol})`,
      );
    }

    await this.auth2faService.assertUser2faIfEnabled(userId, dto.totpCode);

    const withdrawalId = uuidv7();
    const operationId = uuidv7();

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM wallets
        WHERE user_id = ${userId}::uuid AND asset_id = ${asset.id}::uuid
        FOR UPDATE
      `;
      const wallet = await tx.wallet.findUnique({
        where: { userId_assetId: { userId, assetId: asset.id } },
      });
      if (!wallet) {
        throw new WalletNotFoundException(`user ${userId} and asset ${symbol}`);
      }

      if (asset.dailyWithdrawalLimit && asset.dailyWithdrawalLimit.gt(0)) {
        const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const dailyAgg = await tx.withdrawal.aggregate({
          where: {
            userId,
            assetId: asset.id,
            createdAt: { gte: since24h },
            status: {
              notIn: [WithdrawalStatus.FAILED, WithdrawalStatus.CANCELLED],
            },
          },
          _sum: { amount: true },
        });
        const used24h = dailyAgg._sum.amount ?? new Prisma.Decimal(0);
        if (used24h.plus(amount).gt(asset.dailyWithdrawalLimit)) {
          throw new BadRequestException(
            `Exceeds 24h withdrawal limit of ${formatDecimal(asset.dailyWithdrawalLimit)} ${symbol}`,
          );
        }
      }

      await this.walletBalanceService.debitAvailable(tx, {
        walletId: wallet.id,
        amount,
        entryType: LedgerEntryType.WITHDRAWAL,
        referenceType: ReferenceType.WITHDRAWAL,
        referenceId: withdrawalId,
        operationId,
      });

      const row = await tx.withdrawal.create({
        data: {
          id: withdrawalId,
          userId,
          assetId: asset.id,
          toAddress: dto.toAddress,
          amount,
          fee,
          status: WithdrawalStatus.PENDING,
        },
        include: { asset: { select: { symbol: true } } },
      });

      await tx.notification.create({
        data: {
          userId,
          type: NotificationType.WALLET,
          title: `Yêu cầu rút ${formatDecimal(amount)} ${symbol}`,
          message: `Lệnh rút ${formatDecimal(amount)} ${symbol} tới ví ${dto.toAddress} đang chờ xử lý.`,
        },
      });

      await enqueuePrivateOutboxEvent(tx, {
        messageType: 'WithdrawalUpdated',
        userId,
        correlationId: row.id,
        payload: buildWithdrawalUpdatedPayload(row),
      });
      await enqueueWalletSnapshotById(tx, wallet.id);

      return row;
    });

    return this.toItem(created);
  }

  async cancelWithdrawal(userId: string, withdrawalId: string) {
    const operationId = uuidv7();

    const updated = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          status: WithdrawalStatus;
          assetId: string;
          amount: string;
        }>
      >`
        SELECT id, status, asset_id as "assetId", amount::text as "amount"
        FROM withdrawals
        WHERE id = ${withdrawalId}::uuid AND user_id = ${userId}::uuid
        FOR UPDATE
      `;

      const row = rows[0];
      if (!row) {
        throw new NotFoundException('Withdrawal request not found');
      }
      if (row.status !== WithdrawalStatus.PENDING) {
        throw new UnprocessableEntityException(
          'Only PENDING withdrawals can be cancelled',
        );
      }

      const wallet = await tx.wallet.findUnique({
        where: { userId_assetId: { userId, assetId: row.assetId } },
      });
      if (!wallet) {
        throw new WalletNotFoundException(
          `user ${userId} and asset ${row.assetId}`,
        );
      }

      const refundAmount = new Prisma.Decimal(row.amount);
      await this.walletBalanceService.creditAvailable(tx, {
        walletId: wallet.id,
        amount: refundAmount,
        entryType: LedgerEntryType.WITHDRAWAL,
        referenceType: ReferenceType.WITHDRAWAL,
        referenceId: row.id,
        operationId,
      });

      const saved = await tx.withdrawal.update({
        where: { id: row.id },
        data: {
          status: WithdrawalStatus.CANCELLED,
          processedAt: new Date(),
        },
        include: { asset: { select: { symbol: true } } },
      });

      await tx.notification.create({
        data: {
          userId,
          type: NotificationType.WALLET,
          title: `Đã huỷ rút ${saved.asset.symbol}`,
          message: `Lệnh rút ${formatDecimal(refundAmount)} ${saved.asset.symbol} đã được huỷ và hoàn lại vào số dư khả dụng.`,
        },
      });

      await enqueuePrivateOutboxEvent(tx, {
        messageType: 'WithdrawalUpdated',
        userId,
        correlationId: saved.id,
        payload: buildWithdrawalUpdatedPayload(saved),
      });
      await enqueueWalletSnapshotById(tx, wallet.id);

      return saved;
    });

    return this.toItem(updated);
  }

  private toItem(w: WithdrawalWithAsset) {
    return {
      id: w.id,
      assetSymbol: w.asset.symbol,
      toAddress: w.toAddress,
      amount: formatDecimal(w.amount),
      fee: formatDecimal(w.fee),
      netAmount: formatDecimal(w.amount.minus(w.fee)),
      status: w.status,
      txHash: w.txHash,
      failureReason: w.failureReason,
      processedAt: w.processedAt?.toISOString() ?? null,
      createdAt: w.createdAt.toISOString(),
    };
  }
}
