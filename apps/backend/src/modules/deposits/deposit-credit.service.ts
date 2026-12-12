import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { LedgerEntryType, Prisma } from '../../generated/prisma';
import {
  enqueuePrivateOutboxEvent,
  enqueueWalletSnapshotById,
  findWalletByAssetIdOrThrow,
  formatDecimal,
  ReferenceType,
} from '../../common';
import { WalletBalanceService } from '../wallets/services/wallet-balance.service';

const CONSUMER_NAME = 'deposit-credit-v1';

@Injectable()
export class DepositCreditService {
  private readonly logger = new Logger(DepositCreditService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly walletBalanceService: WalletBalanceService,
  ) {}

  async creditDeposit(depositId: string, messageId: string): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        // 1. Idempotency guard
        const existing = await tx.processedEvent.findFirst({
          where: { consumerName: CONSUMER_NAME, messageId },
        });
        if (existing) {
          this.logger.log(`Duplicate message ${messageId}, skipping credit`);
          return;
        }

        // 2. Lock Deposit row + join Asset for decimals and symbol
        const deposits = await tx.$queryRaw<
          Array<{
            id: string;
            status: string;
            user_id: string;
            asset_id: string;
            tx_hash: string | null;
            amount: string | null;
            decimals: number;
            symbol: string;
          }>
        >`
          SELECT d.id, d.status, d.user_id, d.asset_id, d.tx_hash, d.amount::text, a.decimals, a.symbol
          FROM deposits d
          JOIN assets a ON a.id = d.asset_id
          WHERE d.id = ${depositId}::uuid
          FOR UPDATE
        `;
        const dep = deposits[0];
        if (!dep) throw new Error(`Deposit ${depositId} not found`);

        if (dep.status === 'CREDITED') {
          this.logger.log(`Deposit ${depositId} already CREDITED, skipping`);
          return;
        }
        if (dep.status === 'FAILED' || dep.status === 'EXPIRED') {
          this.logger.warn(
            `Deposit ${depositId} in terminal state ${dep.status}, skipping`,
          );
          return;
        }
        if (!dep.amount) {
          throw new Error(
            `Deposit ${depositId} has no amount yet — cannot credit`,
          );
        }

        const amount = new Prisma.Decimal(dep.amount);

        // 3. Upsert Wallet (ensure row exists) & credit available via shared WalletBalanceService
        await tx.$executeRaw`
          INSERT INTO wallets (id, user_id, asset_id, available_balance, locked_balance, created_at, updated_at)
          VALUES (gen_random_uuid(), ${dep.user_id}::uuid, ${dep.asset_id}::uuid, 0, 0, now(), now())
          ON CONFLICT (user_id, asset_id) DO NOTHING
        `;

        const wallet = await findWalletByAssetIdOrThrow(
          tx,
          dep.user_id,
          dep.asset_id,
          dep.symbol,
        );

        await this.walletBalanceService.creditAvailable(tx, {
          walletId: wallet.id,
          amount,
          entryType: LedgerEntryType.DEPOSIT,
          referenceType: ReferenceType.DEPOSIT,
          referenceId: depositId,
          // BUG-01 fix: use messageId (unique per credit attempt) not depositId
          operationId: messageId,
        });

        // 4. Update Deposit → CREDITED
        await tx.$executeRaw`
          UPDATE deposits
          SET status = 'CREDITED', credited_at = now(), updated_at = now()
          WHERE id = ${depositId}::uuid
        `;

        // 5. Outbox DepositUpdated + WalletUpdated events → published to MARKET_EVENTS_STREAM
        // so MarketEventsConsumerService can forward them via WebSocket to the user.
        await enqueuePrivateOutboxEvent(tx, {
          messageType: 'DepositUpdated',
          userId: dep.user_id,
          correlationId: depositId,
          payload: {
            depositId,
            userId: dep.user_id,
            assetId: dep.asset_id,
            assetSymbol: dep.symbol,
            txHash: dep.tx_hash,
            amount: formatDecimal(amount),
            status: 'CREDITED',
            creditedAt: new Date().toISOString(),
          },
        });
        await enqueueWalletSnapshotById(tx, wallet.id);

        // 9. Mark processedEvent for idempotency
        await tx.processedEvent.create({
          data: {
            consumerName: CONSUMER_NAME,
            messageId,
            messageType: 'DepositConfirmed',
            payloadHash: messageId,
            result: 'CREDITED',
            resultReferenceId: depositId,
          },
        });

        this.logger.log(
          `Credited ${amount.toFixed()} to wallet ${wallet.id} for deposit ${depositId}`,
        );
      },
      { timeout: 15_000 },
    );
  }
}
