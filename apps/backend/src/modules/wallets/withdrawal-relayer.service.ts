import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ethers } from 'ethers';
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import {
  LedgerEntryType,
  NotificationType,
  Prisma,
  WithdrawalStatus,
} from '../../generated/prisma';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  buildWithdrawalUpdatedPayload,
  enqueuePrivateOutboxEvent,
  enqueueWalletSnapshotById,
  formatDecimal,
  queryLogsChunked,
  ReferenceType,
} from '../../common';
import { WalletBalanceService } from './wallet-balance.service';
import { v7 as uuidv7 } from 'uuid';

const EXCHANGE_VAULT_WITHDRAW_ABI = [
  'function withdraw(address token, address to, uint256 amount, bytes32 withdrawalId) external',
  'function processedWithdrawals(bytes32 withdrawalId) view returns (bool)',
  'event Withdrawn(bytes32 indexed withdrawalId, address indexed to, address indexed token, uint256 amount)',
];

const RELEASE_LOCK_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';
const LOW_ETH_WARN_THRESHOLD = ethers.parseEther('0.05');

@Injectable()
export class WithdrawalRelayerService {
  private readonly logger = new Logger(WithdrawalRelayerService.name);
  private readonly localLocks = new Map<string, Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly walletBalanceService: WalletBalanceService,
    @Optional() @Inject('REDIS_CLIENT') private readonly redis?: Redis,
  ) {}

  private get rpcUrl(): string {
    return process.env['BLOCKCHAIN_RPC_URL']?.trim() ?? '';
  }

  private get vaultAddress(): string {
    return process.env['EXCHANGE_VAULT_ADDRESS']?.trim() ?? '';
  }

  private get relayerKey(): string {
    return (
      process.env['HOT_WALLET_PRIVATE_KEY']?.trim() ||
      process.env['DEPLOYER_PRIVATE_KEY']?.trim() ||
      ''
    );
  }

  isConfigured(): boolean {
    return Boolean(this.rpcUrl && this.vaultAddress && this.relayerKey);
  }

  /**
   * Thực thi lệnh rút đã ở trạng thái PROCESSING trên ExchangeVault.
   * An toàn khi retry nhờ processedWithdrawals[bytes32] trên smart contract.
   */
  async executeOnChain(withdrawalId: string): Promise<string> {
    const withdrawal = await this.prisma.withdrawal.findUnique({
      where: { id: withdrawalId },
      include: {
        asset: {
          select: { symbol: true, decimals: true, contractAddress: true },
        },
      },
    });

    if (!withdrawal) {
      throw new Error(`Withdrawal ${withdrawalId} not found`);
    }
    if (!withdrawal.asset.contractAddress) {
      throw new Error(
        `Asset ${withdrawal.asset.symbol} has no contract address configured`,
      );
    }
    if (!this.isConfigured()) {
      throw new Error('On-chain withdrawal relayer is not configured');
    }

    const netAmount = withdrawal.amount.minus(withdrawal.fee);
    if (netAmount.lte(0)) {
      throw new Error('Net withdrawal amount must be positive');
    }

    const provider = new ethers.JsonRpcProvider(this.rpcUrl);
    const signer = new ethers.Wallet(this.relayerKey, provider);
    const vault = new ethers.Contract(
      this.vaultAddress,
      EXCHANGE_VAULT_WITHDRAW_ABI,
      signer,
    );

    const onChainId = ethers.id(withdrawalId);
    const rawAmount = ethers.parseUnits(
      netAmount.toFixed(withdrawal.asset.decimals, Prisma.Decimal.ROUND_DOWN),
      withdrawal.asset.decimals,
    );

    try {
      const txHash = await this.withNonceLock(signer.address, async () => {
        const ethBalance = await provider.getBalance(signer.address);
        if (ethBalance < LOW_ETH_WARN_THRESHOLD) {
          this.logger.warn(
            `Low ETH gas balance on relayer ${signer.address}: ${ethers.formatEther(ethBalance)} ETH`,
          );
        }

        const alreadyProcessed = (await vault.processedWithdrawals(
          onChainId,
        )) as boolean;

        if (alreadyProcessed) {
          const latestBlock = await provider.getBlockNumber();
          const startEnv = Number(process.env['BLOCKCHAIN_START_BLOCK'] ?? '');
          const fromBlock =
            Number.isInteger(startEnv) && startEnv >= 0
              ? startEnv
              : Math.max(0, latestBlock - 5000);
          const chunkSize = Math.max(
            1,
            Number(process.env['BLOCKCHAIN_LOG_CHUNK_SIZE'] ?? '500') || 500,
          );
          const filter = vault.filters.Withdrawn(onChainId);
          const logs = await queryLogsChunked(
            vault,
            filter,
            fromBlock,
            latestBlock,
            chunkSize,
          );
          const matched = logs[logs.length - 1];
          return (
            (matched as { transactionHash?: string } | undefined)
              ?.transactionHash ?? null
          );
        }

        const nonce = await signer.getNonce('pending');
        const tx = (await vault.withdraw(
          withdrawal.asset.contractAddress,
          withdrawal.toAddress,
          rawAmount,
          onChainId,
          { nonce },
        )) as ethers.TransactionResponse;
        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) {
          throw new Error(`On-chain tx reverted: ${tx.hash}`);
        }
        return receipt.hash;
      });

      await this.markCompleted(withdrawalId, txHash);
      return txHash ?? '';
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `On-chain withdrawal ${withdrawalId} failed: ${reason}`,
      );
      await this.markFailedAndRefund(withdrawalId, reason);
      throw error;
    } finally {
      provider.destroy();
    }
  }

  private async markCompleted(
    withdrawalId: string,
    txHash: string | null,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.withdrawal.findUnique({
        where: { id: withdrawalId },
        include: { asset: { select: { symbol: true } } },
      });
      if (!row || row.status !== WithdrawalStatus.PROCESSING) return;

      const saved = await tx.withdrawal.update({
        where: { id: withdrawalId },
        data: {
          status: WithdrawalStatus.COMPLETED,
          txHash,
          processedAt: new Date(),
        },
        include: { asset: { select: { symbol: true } } },
      });

      await tx.notification.create({
        data: {
          userId: row.userId,
          type: NotificationType.WALLET,
          title: `Rút ${formatDecimal(row.amount)} ${row.asset.symbol} hoàn tất`,
          message: `Lệnh rút ${formatDecimal(row.amount)} ${row.asset.symbol} đã được xử lý on-chain${txHash ? ` (TX: ${txHash.slice(0, 14)}...)` : ''}.`,
        },
      });
      await enqueuePrivateOutboxEvent(tx, {
        messageType: 'WithdrawalUpdated',
        userId: saved.userId,
        correlationId: saved.id,
        payload: buildWithdrawalUpdatedPayload(saved),
      });
    });
  }

  private async markFailedAndRefund(
    withdrawalId: string,
    reason: string,
  ): Promise<void> {
    const operationId = uuidv7();
    await this.prisma.$transaction(async (tx) => {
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
      if (!row || row.status !== WithdrawalStatus.PROCESSING) return;

      const wallet = await tx.wallet.findUnique({
        where: { userId_assetId: { userId: row.userId, assetId: row.assetId } },
      });
      if (wallet) {
        await this.walletBalanceService.creditAvailable(tx, {
          walletId: wallet.id,
          amount: new Prisma.Decimal(row.amount),
          entryType: LedgerEntryType.WITHDRAWAL,
          referenceType: ReferenceType.WITHDRAWAL,
          referenceId: row.id,
          operationId,
        });
      }

      const saved = await tx.withdrawal.update({
        where: { id: row.id },
        data: {
          status: WithdrawalStatus.FAILED,
          failureReason: reason.slice(0, 500),
          processedAt: new Date(),
        },
        include: { asset: { select: { symbol: true } } },
      });

      await tx.notification.create({
        data: {
          userId: row.userId,
          type: NotificationType.WALLET,
          title: `Rút ${saved.asset.symbol} thất bại`,
          message: `Giao dịch on-chain thất bại và số dư ${formatDecimal(saved.amount)} ${saved.asset.symbol} đã được hoàn trả.`,
        },
      });
      await enqueuePrivateOutboxEvent(tx, {
        messageType: 'WithdrawalUpdated',
        userId: saved.userId,
        correlationId: saved.id,
        payload: buildWithdrawalUpdatedPayload(saved),
      });
      if (wallet) {
        await enqueueWalletSnapshotById(tx, wallet.id);
      }
    });
  }

  async withNonceLock<T>(
    signerAddress: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const normalized = signerAddress.toLowerCase();
    const prev = this.localLocks.get(normalized) ?? Promise.resolve();
    let releaseLocal!: () => void;
    const current = new Promise<void>((resolve) => {
      releaseLocal = resolve;
    });
    this.localLocks.set(
      normalized,
      prev.then(() => current),
    );

    await prev;

    const lockKey = `lock:relayer:nonce:${normalized}`;
    const lockToken = randomUUID();
    let redisAcquired = false;

    try {
      if (this.redis) {
        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline) {
          const ok = await this.redis.set(
            lockKey,
            lockToken,
            'PX',
            60_000,
            'NX',
          );
          if (ok === 'OK') {
            redisAcquired = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        if (!redisAcquired) {
          throw new Error(`Timed out acquiring nonce lock for ${normalized}`);
        }
      }

      return await fn();
    } finally {
      if (redisAcquired && this.redis) {
        await this.redis
          .eval(RELEASE_LOCK_LUA, 1, lockKey, lockToken)
          .catch(() => undefined);
      }
      releaseLocal();
    }
  }
}
