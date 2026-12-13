import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { MarketKlinesService } from '../services/market-klines.service';
import { MarketOrderbookService } from '../services/market-orderbook.service';
import { MarketService } from '../services/market.service';

@ApiTags('Markets')
@Controller()
export class MarketController {
  constructor(
    private readonly marketService: MarketService,
    private readonly orderbookService: MarketOrderbookService,
    private readonly klinesService: MarketKlinesService,
  ) {}

  // ─── Standard routes (08-api-design.md) ───────────────────────────────────

  @Get('markets')
  @ApiOperation({
    summary: 'List all active/suspended trading pairs with tickers',
  })
  listMarkets() {
    return this.marketService.listMarkets();
  }

  @Get('markets/:symbol')
  @ApiOperation({ summary: 'Get market details for a symbol' })
  getMarketDetail(@Param('symbol') symbol: string) {
    return this.marketService.getMarketDetail(symbol);
  }

  @Get('markets/:symbol/order-book')
  @ApiOperation({ summary: 'Get order book snapshot for a symbol' })
  @ApiQuery({ name: 'depth', required: false, example: 50 })
  getOrderBook(
    @Param('symbol') symbol: string,
    @Query('depth') depth?: number,
  ) {
    return this.orderbookService.getOrderBook(symbol, depth);
  }

  @Get('markets/:symbol/orderbook')
  getOrderBookNoHyphen(
    @Param('symbol') symbol: string,
    @Query('depth') depth?: number,
  ) {
    return this.orderbookService.getOrderBook(symbol, depth);
  }

  @Get('markets/:symbol/trades')
  getRecentTrades(
    @Param('symbol') symbol: string,
    @Query('limit') limit?: number,
  ) {
    return this.marketService.getRecentTrades(symbol, limit);
  }

  @Get('markets/:symbol/ticker')
  getMarketTicker(@Param('symbol') symbol: string) {
    return this.marketService.getMarketTicker(symbol);
  }

  @Get('markets/:symbol/klines')
  getKlines(
    @Param('symbol') symbol: string,
    @Query('interval') interval?: string,
    @Query('limit') limit?: number,
  ) {
    return this.klinesService.getKlines(symbol, interval, limit);
  }

  // ─── Phase 7 Plan aliases (/market/*) ─────────────────────────────────────

  @Get('market/pairs')
  listMarketPairs() {
    return this.marketService.listMarkets();
  }

  @Get('market/orderbook/:symbol')
  getOrderBookAlias(
    @Param('symbol') symbol: string,
    @Query('depth') depth?: number,
  ) {
    return this.orderbookService.getOrderBook(symbol, depth);
  }

  @Get('market/trades/:symbol')
  getRecentTradesAlias(
    @Param('symbol') symbol: string,
    @Query('limit') limit?: number,
  ) {
    return this.marketService.getRecentTrades(symbol, limit);
  }

  @Get('market/ticker/:symbol')
  getMarketTickerAlias(@Param('symbol') symbol: string) {
    return this.marketService.getMarketTicker(symbol);
  }

  @Get('market/klines/:symbol')
  getKlinesAlias(
    @Param('symbol') symbol: string,
    @Query('interval') interval?: string,
    @Query('limit') limit?: number,
  ) {
    return this.klinesService.getKlines(symbol, interval, limit);
  }
}
