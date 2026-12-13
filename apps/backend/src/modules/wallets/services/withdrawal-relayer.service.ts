import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ethers } from 'ethers';
import type { Redis } from 'ioredis';
import { v7 as uuidv7 } from 'uuid';
import { Prisma, WithdrawalStatus } from '../../../generated/prisma';
import {
  formatDecimal,
  getBlockchainEnvConfig,
  queryLogsChunked,
  type PrismaTx,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { completeWithdrawalTx, refundAndCloseWithdrawalTx } from '../helpers';
import { WalletBalanceService } from './wallet-balance.service';

const EXCHANGE_VAULT_WITHDRAW_ABI = [
  'function withdraw(address token, address to, uint256 amount, bytes32 withdrawalId) external',
  'function processedWithdrawals(bytes32 withdrawalId) view returns (bool)',
  'event Withdrawn(bytes32 indexed withdrawalId, address indexed to, address indexed token, uint256 amount)',
];
const RELEASE_LOCK_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';
const LOW_ETH_WARN_THRESHOLD = ethers.parseEther('0.05');

interface RelayerExecutionState {
  broadcastTxHash: string | null;
  alreadyOnChain: boolean;
  explicitRevert: boolean;
}

@Injectable()
export class WithdrawalRelayerService {
  private readonly logger = new Logger(WithdrawalRelayerService.name);
  private readonly localLocks = new Map<string, Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly walletBalanceService: WalletBalanceService,
    @Optional() @Inject('REDIS_CLIENT') private readonly redis?: Redis,
  ) {}

  private get relayerKey(): string {
    return (
      process.env['HOT_WALLET_PRIVATE_KEY']?.trim() ||
      process.env['DEPLOYER_PRIVATE_KEY']?.trim() ||
      ''
    );
  }

  isConfigured(): boolean {
    const env = getBlockchainEnvConfig();
    return Boolean(env.rpcUrl && env.vaultAddress && this.relayerKey);
  }

  protected createRelayerClient() {
    const env = getBlockchainEnvConfig();
    const provider = new ethers.JsonRpcProvider(env.rpcUrl);
    const signer = new ethers.Wallet(this.relayerKey, provider);
    const vault = new ethers.Contract(
      env.vaultAddress,
      EXCHANGE_VAULT_WITHDRAW_ABI,
      signer,
    );
    return { provider, signer, vault };
  }

  /** Serializes execution locally and across workers via Redis `SET PX NX`. */
  private async withDistributedMutex<T>(
    lockKey: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const prev = this.localLocks.get(lockKey) ?? Promise.resolve();
    let releaseLocal!: () => void;
    const current = new Promise<void>((resolve) => {
      releaseLocal = resolve;
    });
    this.localLocks.set(
      lockKey,
      prev.then(() => current),
    );
    await prev;

    const lockToken = randomUUID();
    let redisAcquired = false;
    try {
      if (this.redis) {
        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline) {
          if (
            (await this.redis.set(lockKey, lockToken, 'PX', 60_000, 'NX')) ===
            'OK'
          ) {
            redisAcquired = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        if (!redisAcquired) {
          throw new Error(`Timed out acquiring lock ${lockKey}`);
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

  /** Executes a `PROCESSING` withdrawal under per-withdrawal lock and replay protection. */
  async executeOnChain(withdrawalId: string): Promise<string> {
    return this.withDistributedMutex(
      `lock:relayer:withdrawal:${withdrawalId}`,
      () => this.executeOnChainLocked(withdrawalId),
    );
  }

  /** Serializes concurrent on-chain transactions sharing the same hot-wallet signer nonce. */
  async withNonceLock<T>(
    signerAddress: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    return this.withDistributedMutex(
      `lock:relayer:nonce:${signerAddress.toLowerCase()}`,
      fn,
    );
  }

  private async executeOnChainLocked(withdrawalId: string): Promise<string> {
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
    if (withdrawal.status === WithdrawalStatus.COMPLETED) {
      return withdrawal.txHash ?? '';
    }
    if (withdrawal.status !== WithdrawalStatus.PROCESSING) {
      throw new Error(
        `Withdrawal ${withdrawalId} is in status ${withdrawal.status}, expected PROCESSING`,
      );
    }
    if (!withdrawal.asset.contractAddress) {
      const reason = `Asset ${withdrawal.asset.symbol} has no contract address configured`;
      await this.markFailedAndRefund(withdrawalId, reason);
      throw new Error(reason);
    }
    if (!this.isConfigured()) {
      throw new Error('On-chain withdrawal relayer is not configured');
    }

    const netAmount = withdrawal.amount.minus(withdrawal.fee);
    if (netAmount.lte(0)) {
      const reason = 'Net withdrawal amount must be positive';
      await this.markFailedAndRefund(withdrawalId, reason);
      throw new Error(reason);
    }

    const { provider, signer, vault } = this.createRelayerClient();
    const onChainId = ethers.id(withdrawalId);
    const rawAmount = ethers.parseUnits(
      netAmount.toFixed(withdrawal.asset.decimals, Prisma.Decimal.ROUND_DOWN),
      withdrawal.asset.decimals,
    );
    const state: RelayerExecutionState = {
      broadcastTxHash: withdrawal.txHash ?? null,
      alreadyOnChain: false,
      explicitRevert: false,
    };
    let enteredCompletion = false;

    try {
      const resolvedTxHash = state.broadcastTxHash
        ? await this.checkExistingBroadcastTx(
            provider,
            vault,
            onChainId,
            state.broadcastTxHash,
            state,
          )
        : await this.withNonceLock(signer.address, () =>
            this.broadcastOrRecoverTx(
              provider,
              signer,
              vault,
              withdrawalId,
              withdrawal.asset.contractAddress!,
              withdrawal.toAddress,
              rawAmount,
              onChainId,
              state,
            ),
          );

      enteredCompletion = true;
      await this.runIfProcessing(withdrawalId, (tx, row) =>
        completeWithdrawalTx(tx, this.walletBalanceService, {
          withdrawalId,
          userId: row.userId,
          txHash: resolvedTxHash,
          notificationMessage: (w) =>
            `Lệnh rút ${formatDecimal(w.amount)} ${w.asset.symbol} đã được xử lý on-chain${resolvedTxHash ? ` (TX: ${resolvedTxHash.slice(0, 14)}...)` : ''}.`,
        }),
      );
      return resolvedTxHash ?? '';
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const canSafelyRefund =
        state.explicitRevert ||
        (!state.broadcastTxHash && !state.alreadyOnChain && !enteredCompletion);

      if (canSafelyRefund) {
        this.logger.error(
          `On-chain withdrawal ${withdrawalId} failed pre-broadcast or reverted: ${reason}`,
        );
        await this.markFailedAndRefund(withdrawalId, reason);
      } else {
        this.logger.error(
          `On-chain withdrawal ${withdrawalId} entered uncertain/post-broadcast failure (tx=${state.broadcastTxHash ?? 'unknown'}): ${reason}. Leaving PROCESSING without auto-refund.`,
        );
      }
      throw error;
    } finally {
      provider.destroy();
    }
  }

  private async checkExistingBroadcastTx(
    provider: ethers.JsonRpcProvider,
    vault: ethers.Contract,
    onChainId: string,
    broadcastTxHash: string,
    state: RelayerExecutionState,
  ): Promise<string | null> {
    const existingReceipt =
      await provider.getTransactionReceipt(broadcastTxHash);
    if (existingReceipt) {
      if (existingReceipt.status === 1) return existingReceipt.hash;
      state.explicitRevert = true;
      throw new Error(`On-chain tx reverted: ${broadcastTxHash}`);
    }
    const done = (await vault.processedWithdrawals(onChainId)) as boolean;
    if (!done) {
      throw new Error(
        `Pending broadcast tx ${broadcastTxHash} has no receipt yet; skipping re-broadcast and refund`,
      );
    }
    state.alreadyOnChain = true;
    return broadcastTxHash;
  }

  private async broadcastOrRecoverTx(
    provider: ethers.JsonRpcProvider,
    signer: ethers.Wallet,
    vault: ethers.Contract,
    withdrawalId: string,
    contractAddress: string,
    toAddress: string,
    rawAmount: bigint,
    onChainId: string,
    state: RelayerExecutionState,
  ): Promise<string | null> {
    const ethBalance = await provider.getBalance(signer.address);
    if (ethBalance < LOW_ETH_WARN_THRESHOLD) {
      this.logger.warn(
        `Low ETH gas balance on relayer ${signer.address}: ${ethers.formatEther(ethBalance)} ETH`,
      );
    }

    if (await vault.processedWithdrawals(onChainId)) {
      state.alreadyOnChain = true;
      const latestBlock = await provider.getBlockNumber();
      const env = getBlockchainEnvConfig();
      const fromBlock =
        env.startBlock !== undefined && env.startBlock >= 0n
          ? Number(env.startBlock)
          : Math.max(0, latestBlock - 5000);
      const logs = await queryLogsChunked(
        vault,
        vault.filters.Withdrawn(onChainId),
        fromBlock,
        latestBlock,
        env.logChunkSize,
      );
      const matched = logs[logs.length - 1] as
        { transactionHash?: string } | undefined;
      const foundHash = matched?.transactionHash ?? null;
      if (foundHash) await this.persistTxHash(withdrawalId, foundHash);
      return foundHash;
    }

    const nonce = await signer.getNonce('pending');
    const tx = (await vault.withdraw(
      contractAddress,
      toAddress,
      rawAmount,
      onChainId,
      { nonce },
    )) as ethers.TransactionResponse;
    state.broadcastTxHash = tx.hash;
    await this.persistTxHash(withdrawalId, tx.hash);

    const receipt = await tx.wait();
    if (!receipt) {
      throw new Error(
        `Receipt missing after broadcast for tx ${tx.hash}; awaiting confirmation`,
      );
    }
    if (receipt.status !== 1) {
      state.explicitRevert = true;
      throw new Error(`On-chain tx reverted: ${tx.hash}`);
    }
    return receipt.hash;
  }

  private persistTxHash(withdrawalId: string, txHash: string) {
    return this.prisma.withdrawal.updateMany({
      where: {
        id: withdrawalId,
        status: WithdrawalStatus.PROCESSING,
        txHash: null,
      },
      data: { txHash },
    });
  }

  private async runIfProcessing(
    withdrawalId: string,
    fn: (
      tx: PrismaTx,
      row: {
        id: string;
        userId: string;
        assetId: string;
        status: WithdrawalStatus;
        amount: string;
      },
    ) => Promise<unknown>,
  ): Promise<void> {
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
      await fn(tx, row);
    });
  }

  private markFailedAndRefund(withdrawalId: string, reason: string) {
    const operationId = uuidv7();
    return this.runIfProcessing(withdrawalId, (tx, row) =>
      refundAndCloseWithdrawalTx(tx, this.walletBalanceService, {
        withdrawalId: row.id,
        userId: row.userId,
        assetId: row.assetId,
        amount: row.amount,
        operationId,
        nextStatus: WithdrawalStatus.FAILED,
        failureReason: reason.slice(0, 500),
        throwIfWalletMissing: false,
        notificationTitle: (symbol) => `Rút ${symbol} thất bại`,
        notificationMessage: (symbol, refundAmount) =>
          `Giao dịch on-chain thất bại và số dư ${formatDecimal(refundAmount)} ${symbol} đã được hoàn trả.`,
      }),
    );
  }
}
