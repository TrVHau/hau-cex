import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ethers } from 'ethers';
import {
  getBlockchainEnvConfig,
  PollingLoop,
  toDeterministicUuid,
} from '../../common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { DepositCreditService } from '../../modules/deposits/deposit-credit.service';

const POLL_INTERVAL_MS = 5000;
const REORG_MISS_THRESHOLD = 12;

@Injectable()
export class DepositConfirmationWorker
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(DepositConfirmationWorker.name);
  private readonly loop = new PollingLoop();
  private provider: ethers.JsonRpcProvider | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly depositCredit: DepositCreditService,
  ) {}

  onModuleInit(): void {
    const { rpcUrl } = getBlockchainEnvConfig();
    if (!rpcUrl) {
      this.logger.warn(
        'Deposit confirmation worker disabled (BLOCKCHAIN_RPC_URL not set)',
      );
      return;
    }

    this.provider = new ethers.JsonRpcProvider(rpcUrl);
    this.loop.start(() => this.pollConfirmations(), {
      intervalMs: POLL_INTERVAL_MS,
      onError: (err) =>
        this.logger.error('Error in deposit confirmation polling loop', err),
    });
    this.logger.log(`Deposit confirmation worker started (rpc=${rpcUrl})`);
  }

  async onModuleDestroy(): Promise<void> {
    await this.loop.stop();
    this.provider?.destroy();
  }

  async pollConfirmations(): Promise<void> {
    if (!this.provider) return;

    const { requiredConfirmations, chainId } = getBlockchainEnvConfig();
    const pendingDeposits = await this.prisma.deposit.findMany({
      where: {
        chainId,
        status: { in: ['DETECTED', 'CONFIRMING'] },
        txHash: { not: null },
        blockNumber: { not: null },
      },
      orderBy: { detectedAt: 'asc' },
      take: 50,
    });
    if (pendingDeposits.length === 0) return;

    const currentBlock = await this.provider.getBlockNumber();

    for (const deposit of pendingDeposits) {
      if (!deposit.txHash || deposit.blockNumber === null) continue;

      const receipt = await this.provider.getTransactionReceipt(deposit.txHash);
      if (!receipt) {
        if (
          currentBlock - Number(deposit.blockNumber) >
          requiredConfirmations + REORG_MISS_THRESHOLD
        ) {
          await this.markFailed(
            deposit.id,
            'Transaction receipt missing past reorg threshold',
          );
        }
        continue;
      }

      if (receipt.status !== 1) {
        await this.markFailed(
          deposit.id,
          'Deposit transaction reverted on-chain',
        );
        continue;
      }

      const canonicalBlockNumber = Number(receipt.blockNumber);
      const confirmations = Math.max(
        1,
        currentBlock - canonicalBlockNumber + 1,
      );
      const reorged =
        Boolean(deposit.blockHash) &&
        receipt.blockHash.toLowerCase() !== deposit.blockHash!.toLowerCase();
      if (reorged) {
        this.logger.warn(
          `Shallow reorg detected for deposit ${deposit.id}: blockHash changed ${deposit.blockHash} -> ${receipt.blockHash} at block ${canonicalBlockNumber}; resetting confirmation tracking`,
        );
      }

      const readyToCredit = confirmations >= requiredConfirmations;
      if (
        reorged ||
        readyToCredit ||
        confirmations !== deposit.confirmationCount
      ) {
        await this.prisma.deposit.update({
          where: { id: deposit.id },
          data: {
            ...(reorged
              ? {
                  blockNumber: BigInt(canonicalBlockNumber),
                  blockHash: receipt.blockHash,
                }
              : {}),
            confirmationCount: confirmations,
            ...(reorged || readyToCredit
              ? { status: readyToCredit ? 'CONFIRMING' : 'DETECTED' }
              : {}),
          },
        });
      }
      if (!readyToCredit) continue;

      await this.depositCredit.creditDeposit(
        deposit.id,
        toDeterministicUuid(`confirm-${deposit.id}-${deposit.txHash}`),
      );
    }
  }

  private async markFailed(
    depositId: string,
    failureReason: string,
  ): Promise<void> {
    this.logger.warn(`Marking deposit ${depositId} FAILED: ${failureReason}`);
    await this.prisma.deposit.updateMany({
      where: { id: depositId, status: { in: ['DETECTED', 'CONFIRMING'] } },
      data: { status: 'FAILED', failureReason },
    });
  }
}
