import {
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { WithdrawalStatus } from '../../generated/prisma';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  buildCursorWhere,
  buildPaginatedResult,
  buildWithdrawalUpdatedPayload,
  enqueuePrivateOutboxEvent,
  formatDecimal,
  PaginatedResponseDto,
} from '../../common';
import { WalletBalanceService } from '../wallets/wallet-balance.service';
import { WithdrawalRelayerService } from '../wallets/withdrawal-relayer.service';
import {
  completeWithdrawalTx,
  formatWithdrawalBase,
  refundAndCloseWithdrawalTx,
  type WithdrawalWithUserAndAsset,
} from '../wallets/wallet-withdrawal.helper';
import { v7 as uuidv7 } from 'uuid';
import { AdminAuditService } from './admin-audit.service';
import { AdminWithdrawalItem } from './types';
import {
  AdminWithdrawalQueryDto,
  CompleteWithdrawalDto,
  RejectWithdrawalDto,
} from './dto/process-withdrawal.dto';

@Injectable()
export class AdminWithdrawalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly walletBalanceService: WalletBalanceService,
    @Optional() private readonly withdrawalRelayer?: WithdrawalRelayerService,
    @Optional() private readonly audit?: AdminAuditService,
  ) {}

  /** Liệt kê yêu cầu rút tiền theo cursor pagination */
  async listWithdrawals(
    query: AdminWithdrawalQueryDto,
  ): Promise<PaginatedResponseDto<AdminWithdrawalItem>> {
    const { status, limit = 20, cursor } = query;
    const cursorFilter = buildCursorWhere(cursor);

    const rows = await this.prisma.withdrawal.findMany({
      where: {
        ...(status && { status }),
        ...(cursorFilter && { OR: cursorFilter.OR }),
      },
      include: {
        user: { select: { email: true } },
        asset: { select: { symbol: true, contractAddress: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    return buildPaginatedResult(rows, limit, (w) => this.toItem(w));
  }

  /** Admin duyệt và xử lý rút tiền (tự động bắn TX on-chain qua ExchangeVault nếu cấu hình relayer) */
  async completeWithdrawal(
    withdrawalId: string,
    dto: CompleteWithdrawalDto,
    adminUserId?: string,
  ): Promise<AdminWithdrawalItem> {
    const manualTxHash = dto.txHash?.trim() || null;

    const prepared = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          userId: string;
          status: WithdrawalStatus;
          contractAddress: string | null;
        }>
      >`
        SELECT w.id, w.user_id as "userId", w.status, a.contract_address as "contractAddress"
        FROM withdrawals w
        JOIN assets a ON a.id = w.asset_id
        WHERE w.id = ${withdrawalId}::uuid
        FOR UPDATE OF w
      `;
      const row = rows[0];
      if (!row) {
        throw new NotFoundException(`Withdrawal ${withdrawalId} not found`);
      }
      if (
        row.status !== WithdrawalStatus.PENDING &&
        !(row.status === WithdrawalStatus.PROCESSING && manualTxHash)
      ) {
        throw new UnprocessableEntityException(
          'Only PENDING withdrawals can be completed',
        );
      }

      const shouldRelayOnChain =
        !manualTxHash &&
        Boolean(row.contractAddress) &&
        Boolean(this.withdrawalRelayer?.isConfigured());

      if (shouldRelayOnChain) {
        const saved = await tx.withdrawal.update({
          where: { id: withdrawalId },
          data: {
            status: WithdrawalStatus.PROCESSING,
            approvedAt: new Date(),
          },
          include: {
            user: { select: { email: true } },
            asset: { select: { symbol: true, contractAddress: true } },
          },
        });
        await enqueuePrivateOutboxEvent(tx, {
          messageType: 'WithdrawalUpdated',
          userId: saved.userId,
          correlationId: saved.id,
          payload: buildWithdrawalUpdatedPayload(saved),
        });
        await this.audit?.record(tx, {
          adminUserId,
          action: 'WITHDRAWAL_APPROVED_ONCHAIN',
          targetType: 'WITHDRAWAL',
          targetId: saved.id,
          before: { status: row.status },
          after: { status: saved.status },
        });
        return { mode: 'ONCHAIN' as const, saved };
      }

      const saved = await completeWithdrawalTx(tx, this.walletBalanceService, {
        withdrawalId,
        userId: row.userId,
        txHash: manualTxHash,
        approvedAt: new Date(),
        notificationMessage: (w) =>
          `Lệnh rút ${formatDecimal(w.amount)} ${w.asset.symbol} đã được duyệt và hoàn thành.`,
      });
      await this.audit?.record(tx, {
        adminUserId,
        action: 'WITHDRAWAL_COMPLETED',
        targetType: 'WITHDRAWAL',
        targetId: saved.id,
        before: { status: row.status },
        after: { status: saved.status, txHash: saved.txHash },
      });

      return { mode: 'MANUAL' as const, saved };
    });

    if (prepared.mode === 'MANUAL') {
      return this.toItem(prepared.saved);
    }

    try {
      await this.withdrawalRelayer!.executeOnChain(withdrawalId);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new UnprocessableEntityException(
        `On-chain withdrawal execution failed: ${msg}`,
      );
    }

    const updated = await this.prisma.withdrawal.findUniqueOrThrow({
      where: { id: withdrawalId },
      include: {
        user: { select: { email: true } },
        asset: { select: { symbol: true, contractAddress: true } },
      },
    });
    return this.toItem(updated);
  }

  /** Admin từ chối lệnh rút PENDING và hoàn trả số dư về Available */
  async rejectWithdrawal(
    withdrawalId: string,
    dto: RejectWithdrawalDto,
    adminUserId?: string,
  ): Promise<AdminWithdrawalItem> {
    const operationId = uuidv7();
    const reason = dto.reason?.trim() || 'Rejected by administrator';

    const updated = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          userId: string;
          assetId: string;
          status: WithdrawalStatus;
          amount: string;
        }>
      >`
        SELECT id, user_id as "userId", asset_id as "assetId", status, amount::text as "amount"
        FROM withdrawals
        WHERE id = ${withdrawalId}::uuid
        FOR UPDATE
      `;
      const row = rows[0];
      if (!row) {
        throw new NotFoundException(`Withdrawal ${withdrawalId} not found`);
      }
      if (row.status !== WithdrawalStatus.PENDING) {
        throw new UnprocessableEntityException(
          'Only PENDING withdrawals can be rejected',
        );
      }

      const saved = await refundAndCloseWithdrawalTx(
        tx,
        this.walletBalanceService,
        {
          withdrawalId: row.id,
          userId: row.userId,
          assetId: row.assetId,
          amount: row.amount,
          operationId,
          nextStatus: WithdrawalStatus.FAILED,
          failureReason: reason,
          notificationTitle: (symbol) => `Lệnh rút ${symbol} bị từ chối`,
          notificationMessage: (symbol, refundAmount) =>
            `Lệnh rút ${formatDecimal(refundAmount)} ${symbol} đã bị từ chối (${reason}) và hoàn lại số dư.`,
        },
      );
      await this.audit?.record(tx, {
        adminUserId,
        action: 'WITHDRAWAL_REJECTED',
        targetType: 'WITHDRAWAL',
        targetId: saved.id,
        before: { status: row.status },
        after: { status: saved.status },
        reason,
      });

      return saved;
    });

    return this.toItem(updated);
  }

  private toItem(w: WithdrawalWithUserAndAsset): AdminWithdrawalItem {
    return {
      ...formatWithdrawalBase(w),
      userId: w.userId,
      userEmail: w.user.email,
      approvedAt: w.approvedAt?.toISOString() ?? null,
    };
  }
}
