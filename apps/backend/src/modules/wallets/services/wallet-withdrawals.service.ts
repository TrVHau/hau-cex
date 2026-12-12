import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  LedgerEntryType,
  NotificationType,
  Prisma,
  WithdrawalStatus,
} from '../../../generated/prisma';
import {
  buildWithdrawalUpdatedPayload,
  enqueuePrivateOutboxEvent,
  enqueueWalletSnapshotById,
  findWalletByAssetIdOrThrow,
  formatDecimal,
  ReferenceType,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { Auth2faService } from '../../auth/services/auth-2fa.service';
import { CreateWithdrawalDto } from '../dto/create-withdrawal.dto';
import {
  formatWithdrawalBase,
  refundAndCloseWithdrawalTx,
  validateActiveAssetAmount,
} from '../helpers';
import { WalletBalanceService } from './wallet-balance.service';
import { v7 as uuidv7 } from 'uuid';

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

    return rows.map((w) => formatWithdrawalBase(w));
  }

  async requestWithdrawal(userId: string, dto: CreateWithdrawalDto) {
    const { symbol, amount, asset } = await validateActiveAssetAmount(
      this.prisma,
      dto.assetSymbol,
      dto.amount,
      { actionLabel: 'withdrawal', requireWithdrawalEnabled: true },
    );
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
      const wallet = await findWalletByAssetIdOrThrow(
        tx,
        userId,
        asset.id,
        symbol,
      );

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

    return formatWithdrawalBase(created);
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

      return refundAndCloseWithdrawalTx(tx, this.walletBalanceService, {
        withdrawalId: row.id,
        userId,
        assetId: row.assetId,
        amount: row.amount,
        operationId,
        nextStatus: WithdrawalStatus.CANCELLED,
        notificationTitle: (symbol) => `Đã huỷ rút ${symbol}`,
        notificationMessage: (symbol, refundAmount) =>
          `Lệnh rút ${formatDecimal(refundAmount)} ${symbol} đã được huỷ và hoàn lại vào số dư khả dụng.`,
      });
    });

    return formatWithdrawalBase(updated);
  }
}
