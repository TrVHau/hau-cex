import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ethers } from 'ethers';
import type { Redis } from 'ioredis';
import { Prisma, WithdrawalStatus } from '../../../generated/prisma';
import { getBlockchainEnvConfig } from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { withDistributedMutex } from '../helpers';
import {
  broadcastOrRecoverWithdrawalTx,
  checkExistingBroadcastTx,
  type RelayerExecutionState,
} from '../relayer/onchain-withdrawal-executor';
import {
  markWithdrawalCompleted,
  markWithdrawalFailedAndRefund,
} from '../relayer/withdrawal-settlement.helper';
import { WalletBalanceService } from './wallet-balance.service';

const EXCHANGE_VAULT_WITHDRAW_ABI = [
  'function withdraw(address token, address to, uint256 amount, bytes32 withdrawalId) external',
  'function processedWithdrawals(bytes32 withdrawalId) view returns (bool)',
  'event Withdrawn(bytes32 indexed withdrawalId, address indexed to, address indexed token, uint256 amount)',
];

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

  /**
   * Executes a `PROCESSING` withdrawal on `ExchangeVault` safely under per-withdrawal lock,
   * txHash persistence prior to confirmation, and `processedWithdrawals` replay protection.
   */
  async executeOnChain(withdrawalId: string): Promise<string> {
    return withDistributedMutex(
      this.localLocks,
      this.redis,
      `lock:relayer:withdrawal:${withdrawalId}`,
      () => this.executeOnChainLocked(withdrawalId),
    );
  }

  /** Serializes concurrent on-chain transactions sharing the same hot-wallet signer nonce. */
  async withNonceLock<T>(
    signerAddress: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const normalized = signerAddress.toLowerCase();
    return withDistributedMutex(
      this.localLocks,
      this.redis,
      `lock:relayer:nonce:${normalized}`,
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
      await markWithdrawalFailedAndRefund(
        this.prisma,
        this.walletBalanceService,
        withdrawalId,
        reason,
      );
      throw new Error(reason);
    }
    if (!this.isConfigured()) {
      throw new Error('On-chain withdrawal relayer is not configured');
    }

    const netAmount = withdrawal.amount.minus(withdrawal.fee);
    if (netAmount.lte(0)) {
      const reason = 'Net withdrawal amount must be positive';
      await markWithdrawalFailedAndRefund(
        this.prisma,
        this.walletBalanceService,
        withdrawalId,
        reason,
      );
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
        ? await checkExistingBroadcastTx(
            provider,
            vault,
            onChainId,
            state.broadcastTxHash,
            state,
          )
        : await this.withNonceLock(signer.address, () =>
            broadcastOrRecoverWithdrawalTx({
              prisma: this.prisma,
              logger: this.logger,
              provider,
              signer,
              vault,
              withdrawalId,
              contractAddress: withdrawal.asset.contractAddress!,
              toAddress: withdrawal.toAddress,
              rawAmount,
              onChainId,
              state,
            }),
          );

      enteredCompletion = true;
      await markWithdrawalCompleted(
        this.prisma,
        this.walletBalanceService,
        withdrawalId,
        resolvedTxHash,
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
        await markWithdrawalFailedAndRefund(
          this.prisma,
          this.walletBalanceService,
          withdrawalId,
          reason,
        );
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
}
