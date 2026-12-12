import { Module } from '@nestjs/common';
import { WalletsModule } from '../wallets/wallets.module';
import { EngineEventConsumerService } from './consumers/engine-event-consumer.service';
import { MarketEventFanoutService } from './services/market-event-fanout.service';
import { OrderAmendHandlerService } from './services/order-amend-handler.service';
import { OrderLifecycleHandlerService } from './services/order-lifecycle-handler.service';
import { TradeSettlementService } from './services/trade-settlement.service';

@Module({
  imports: [WalletsModule],
  providers: [
    EngineEventConsumerService,
    MarketEventFanoutService,
    TradeSettlementService,
    OrderLifecycleHandlerService,
    OrderAmendHandlerService,
  ],
  exports: [EngineEventConsumerService, MarketEventFanoutService],
})
export class EngineEventsModule {}
