import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { ethers } from 'ethers';
import { toDeterministicUuid } from '../common';
import { PrismaService } from '../core/prisma/prisma.service';
import { DepositCreditService } from '../modules/deposits/deposit-credit.service';

const POLL_INTERVAL_MS = 5000;
const REORG_MISS_THRESHOLD = 12;

@Injectable()
export class DepositConfirmationWorker
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(DepositConfirmationWorker.name);
  private provider: ethers.JsonRpcProvider | null = null;
  private running = false;
  private loopPromise: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly depositCredit: DepositCreditService,
  ) {}

  onModuleInit(): void {
    const rpcUrl = process.env['BLOCKCHAIN_RPC_URL'];
    if (!rpcUrl) {
      this.logger.warn(
        'Deposit confirmation worker disabled (BLOCKCHAIN_RPC_URL not set)',
      );
      return;
    }

    this.provider = new ethers.JsonRpcProvider(rpcUrl);
    this.running = true;
    this.loopPromise = this.pollLoop();
    this.logger.log(`Deposit confirmation worker started (rpc=${rpcUrl})`);
  }

  async onModuleDestroy(): Promise<void> {
    this.running = false;
    await Promise.race([
      this.loopPromise ?? Promise.resolve(),
      new Promise<void>((resolve) => setTimeout(resolve, 3000)),
    ]);
    this.provider?.destroy();
  }

  private async pollLoop(): Promise<void> {
    while (this.running) {
      try {
        await this.pollConfirmations();
      } catch (err) {
        this.logger.error('Error in deposit confirmation polling loop', err);
      }
      if (!this.running) break;
      await new Promise<void>((resolve) =>
        setTimeout(resolve, POLL_INTERVAL_MS),
      );
    }
  }

  async pollConfirmations(): Promise<void> {
    if (!this.provider) return;

    const requiredConfirmations = Math.max(
      1,
      Number(process.env['BLOCKCHAIN_CONFIRMATIONS'] ?? '1') || 1,
    );
    const chainId = BigInt(process.env['BLOCKCHAIN_CHAIN_ID'] ?? '31337');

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
        await this.prisma.deposit.update({
          where: { id: deposit.id },
          data: {
            blockNumber: BigInt(canonicalBlockNumber),
            blockHash: receipt.blockHash,
            confirmationCount: confirmations,
            status:
              confirmations >= requiredConfirmations
                ? 'CONFIRMING'
                : 'DETECTED',
          },
        });
        if (confirmations < requiredConfirmations) {
          continue;
        }
      } else if (confirmations < requiredConfirmations) {
        if (confirmations !== deposit.confirmationCount) {
          await this.prisma.deposit.update({
            where: { id: deposit.id },
            data: { confirmationCount: confirmations },
          });
        }
        continue;
      } else {
        await this.prisma.deposit.update({
          where: { id: deposit.id },
          data: {
            confirmationCount: confirmations,
            status: 'CONFIRMING',
          },
        });
      }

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
      where: {
        id: depositId,
        status: { in: ['DETECTED', 'CONFIRMING'] },
      },
      data: {
        status: 'FAILED',
        failureReason,
      },
    });
  }
}
