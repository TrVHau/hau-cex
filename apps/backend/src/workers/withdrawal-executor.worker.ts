import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { WithdrawalStatus } from '../generated/prisma';
import { PrismaService } from '../core/prisma/prisma.service';
import { WithdrawalRelayerService } from '../modules/wallets/withdrawal-relayer.service';

const POLL_INTERVAL_MS = 10_000;
const STUCK_PROCESSING_THRESHOLD_MS = 20_000;

@Injectable()
export class WithdrawalExecutorWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WithdrawalExecutorWorker.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private processing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly relayer: WithdrawalRelayerService,
  ) {}

  onModuleInit(): void {
    if (!this.relayer.isConfigured()) {
      this.logger.warn(
        'Withdrawal executor recovery disabled (relayer not configured)',
      );
      return;
    }

    this.timer = setInterval(() => {
      void this.recoverStuckProcessing();
    }, POLL_INTERVAL_MS);
    this.logger.log('Withdrawal executor worker started');
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async recoverStuckProcessing(): Promise<void> {
    if (this.processing) return;
    this.processing = true;

    try {
      const cutoff = new Date(Date.now() - STUCK_PROCESSING_THRESHOLD_MS);
      const staleRows = await this.prisma.withdrawal.findMany({
        where: {
          status: WithdrawalStatus.PROCESSING,
          txHash: null,
          OR: [{ approvedAt: { lte: cutoff } }, { approvedAt: null }],
        },
        select: { id: true },
        take: 10,
      });

      for (const row of staleRows) {
        try {
          await this.relayer.executeOnChain(row.id);
        } catch (error) {
          this.logger.warn(
            `Recovery execution failed for withdrawal ${row.id}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } finally {
      this.processing = false;
    }
  }
}
