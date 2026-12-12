import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { resolve } from 'node:path';
import { PrismaModule } from './core/prisma/prisma.module';
import { RedisModule } from './core/redis/redis.module';
import { OutboxPollerService } from './modules/outbox/outbox-poller.service';
import { OpenMarketBootstrapService } from './modules/engine/open-market.bootstrap.service';
import { EngineEventsModule } from './modules/engine-events/engine-events.module';
import { DepositsModule } from './modules/deposits/deposits.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { NotificationDispatcherConsumer } from './modules/notifications/consumers/notification-dispatcher.consumer';
import { WalletsModule } from './modules/wallets/wallets.module';
import { BlockchainListenerWorker } from './workers/deposits/blockchain-listener.worker';
import { BlockchainDepositConsumer } from './workers/deposits/blockchain-deposit.consumer';
import { DepositConfirmationWorker } from './workers/deposits/deposit-confirmation.worker';
import { WithdrawalExecutorWorker } from './workers/withdrawals/withdrawal-executor.worker';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [
        resolve(process.cwd(), '.env'),
        resolve(process.cwd(), '../.env'),
        resolve(process.cwd(), '../../.env'),
      ],
    }),
    PrismaModule,
    RedisModule,
    EngineEventsModule,
    DepositsModule,
    WalletsModule,
    NotificationsModule,
  ],
  providers: [
    OutboxPollerService,
    OpenMarketBootstrapService,
    BlockchainListenerWorker,
    BlockchainDepositConsumer,
    DepositConfirmationWorker,
    WithdrawalExecutorWorker,
    NotificationDispatcherConsumer,
  ],
})
export class WorkerModule {}
