import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { enqueueOpenMarketCommand } from '../../common';

@Injectable()
export class OpenMarketBootstrapService implements OnApplicationBootstrap {
  private readonly logger = new Logger(OpenMarketBootstrapService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.bootstrapMarkets().catch((error) => {
      this.logger.error('Failed to bootstrap markets', error);
    });
  }

  private async bootstrapMarkets(): Promise<void> {
    const pairs = await this.prisma.tradingPair.findMany({
      where: { status: 'RECOVERING' },
    });

    for (const pair of pairs) {
      await this.prisma.$transaction(
        async (tx) => {
          const existing = await tx.outboxEvent.findFirst({
            where: {
              messageType: 'OpenMarket',
              partitionKey: pair.id,
              status: 'PENDING',
            },
            select: { id: true },
          });

          if (existing) {
            this.logger.log(
              `OpenMarket outbox already exists for pair ${pair.symbol}, skipping`,
            );
            return;
          }

          await enqueueOpenMarketCommand(tx, pair);

          this.logger.log(`Created OpenMarket outbox for pair ${pair.symbol}`);
        },
        { timeout: 10_000 },
      );
    }
  }
}
