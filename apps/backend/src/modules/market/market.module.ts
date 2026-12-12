import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MarketEventsConsumerService } from './consumers/market-events-consumer.service';
import { MarketController } from './controllers/market.controller';
import { MarketGateway } from './gateways/market.gateway';
import { MarketKlinesService } from './services/market-klines.service';
import { MarketOrderbookService } from './services/market-orderbook.service';
import { MarketStatsService } from './services/market-stats.service';
import { MarketService } from './services/market.service';

@Module({
  imports: [AuthModule],
  controllers: [MarketController],
  providers: [
    MarketGateway,
    MarketService,
    MarketStatsService,
    MarketOrderbookService,
    MarketKlinesService,
    MarketEventsConsumerService,
  ],
  exports: [MarketService, MarketOrderbookService, MarketGateway],
})
export class MarketModule {}
