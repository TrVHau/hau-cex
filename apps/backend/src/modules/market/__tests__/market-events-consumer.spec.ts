jest.mock('uuid', () => ({
  v7: () => '00000000-0000-7000-8000-000000000001',
}));

import type { Redis } from 'ioredis';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import type { Server } from 'socket.io';
import type { SessionSecurityService } from '../../auth/services/session-security.service';
import { Prisma } from '../../../generated/prisma';
import type { PrismaService } from '../../../core/prisma/prisma.service';
import { MarketEventFanoutService } from '../../engine-events/services/market-event-fanout.service';
import {
  MARKET_CONSUMER_GROUP,
  MARKET_EVENTS_STREAM,
} from '../market.constants';
import { MarketGateway } from '../gateways/market.gateway';
import { MarketEventsConsumerService } from '../consumers/market-events-consumer.service';

describe('MarketGateway & MarketEventsConsumerService (P3-2)', () => {
  it('routes OrderUpdated, WalletUpdated, WithdrawalUpdated, DepositUpdated to user rooms', async () => {
    const xack = jest.fn().mockResolvedValue(1);
    const redis = { xack } as unknown as Redis;

    const gateway = new MarketGateway(
      {} as JwtService,
      {} as SessionSecurityService,
      { getOrThrow: () => 'test-secret' } as unknown as ConfigService,
    );

    const emitted: Array<{ room: string; event: string; payload: unknown }> =
      [];
    gateway.server = {
      to: (room: string) => ({
        emit: (event: string, payload: unknown) => {
          emitted.push({ room, event, payload });
        },
      }),
    } as unknown as Server;

    const consumer = new MarketEventsConsumerService(redis, gateway);

    const batch: [string, [string, string[]][]][] = [
      [
        'stream:market:events',
        [
          [
            '100-0',
            [
              'messageType',
              'OrderUpdated',
              'partitionKey',
              'user-1',
              'payload',
              JSON.stringify({ orderId: 'ord-1', status: 'OPEN' }),
            ],
          ],
          [
            '101-0',
            [
              'messageType',
              'WalletUpdated',
              'partitionKey',
              'user-1',
              'payload',
              JSON.stringify({ assetSymbol: 'USDT', availableBalance: '500' }),
            ],
          ],
          [
            '102-0',
            [
              'messageType',
              'WithdrawalUpdated',
              'partitionKey',
              'user-2',
              'payload',
              JSON.stringify({
                userId: 'user-2',
                withdrawalId: 'wd-1',
                status: 'COMPLETED',
              }),
            ],
          ],
          [
            '103-0',
            [
              'messageType',
              'DepositUpdated',
              'partitionKey',
              'user-3',
              'payload',
              JSON.stringify({ depositId: 'dep-1', status: 'CREDITED' }),
            ],
          ],
        ],
      ],
    ];

    await (
      consumer as unknown as {
        processBatchResult: (b: unknown) => Promise<void>;
      }
    ).processBatchResult(batch);

    expect(emitted).toEqual([
      {
        room: 'user:user-1',
        event: 'order.updated',
        payload: { orderId: 'ord-1', status: 'OPEN' },
      },
      {
        room: 'user:user-1',
        event: 'wallet.updated',
        payload: { assetSymbol: 'USDT', availableBalance: '500' },
      },
      {
        room: 'user:user-2',
        event: 'withdrawal.updated',
        payload: {
          userId: 'user-2',
          withdrawalId: 'wd-1',
          status: 'COMPLETED',
        },
      },
      {
        room: 'user:user-3',
        event: 'deposit.updated',
        payload: { depositId: 'dep-1', status: 'CREDITED' },
      },
    ]);
    expect(xack).toHaveBeenCalledWith(
      MARKET_EVENTS_STREAM,
      MARKET_CONSUMER_GROUP,
      '100-0',
      '101-0',
      '102-0',
      '103-0',
    );
  });

  it('MarketEventFanoutService emits private OrderUpdated & WalletUpdated to MARKET_EVENTS_STREAM on TradeCreated', async () => {
    const xaddCalls: unknown[][] = [];
    const exec = jest.fn().mockResolvedValue([]);
    const redis = {
      pipeline: () => ({
        xadd: (...args: unknown[]) => {
          xaddCalls.push(args);
        },
        exec,
      }),
    } as unknown as Redis;

    const prisma = {
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'buy-1',
            userId: 'buyer-1',
            side: 'BUY',
            type: 'LIMIT',
            timeInForce: 'GTC',
            status: 'FILLED',
            price: new Prisma.Decimal('60000'),
            stopPrice: null,
            quantity: new Prisma.Decimal('0.5'),
            filledQuantity: new Prisma.Decimal('0.5'),
            remainingQuantity: new Prisma.Decimal('0'),
            updatedAt: new Date('2026-11-30T00:00:00.000Z'),
            tradingPair: {
              symbol: 'BTC_USDT',
              baseAssetId: 'asset-btc',
              quoteAssetId: 'asset-usdt',
            },
          },
        ]),
      },
      wallet: {
        findMany: jest.fn().mockResolvedValue([
          {
            userId: 'buyer-1',
            assetId: 'asset-btc',
            availableBalance: new Prisma.Decimal('1.5'),
            lockedBalance: new Prisma.Decimal('0'),
            updatedAt: new Date('2026-11-30T00:00:00.000Z'),
            asset: { symbol: 'BTC' },
          },
        ]),
      },
    } as unknown as PrismaService;

    const fanout = new MarketEventFanoutService(prisma, redis);

    await fanout.publishPrivateEngineUpdates('TradeCreated', {
      buyOrderId: 'buy-1',
      sellOrderId: 'sell-1',
    });

    expect(
      xaddCalls.some((c) => c[3] === 'OrderUpdated' && c[5] === 'buyer-1'),
    ).toBe(true);
    expect(
      xaddCalls.some((c) => c[3] === 'WalletUpdated' && c[5] === 'buyer-1'),
    ).toBe(true);
    expect(exec).toHaveBeenCalledTimes(1);
  });
});
