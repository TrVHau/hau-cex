import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { hostname } from 'node:os';
import { Redis } from 'ioredis';
import type { WebhookEventType } from '@hau-cex/shared-types';
import {
  ManagedStreamConsumer,
  MARKET_EVENTS_STREAM,
  parseStreamFieldArray,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { EmailService } from '../services/email.service';
import { WebhooksService } from '../services/webhooks.service';

const NOTIFICATION_CONSUMER_GROUP = 'notification-dispatcher-v1';

interface MappedNotification {
  eventType: WebhookEventType;
  userId: string;
  isOrderEvent: boolean;
  emailSubject: string;
  emailText: string;
  data: Record<string, unknown>;
}

function readStr(
  payload: Record<string, unknown>,
  key: string,
  fallback = '',
): string {
  const val = payload[key];
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'bigint') return String(val);
  return fallback;
}

function mapNotificationEvent(
  messageType: string,
  payload: Record<string, unknown>,
): MappedNotification | null {
  const userId = readStr(payload, 'userId');
  const status = readStr(payload, 'status');
  if (!userId || !status) return null;

  if (messageType === 'OrderUpdated') {
    const symbol = readStr(payload, 'symbol');
    const side = readStr(payload, 'side');
    const qty =
      readStr(payload, 'filledQuantity') || readStr(payload, 'quantity');
    const orderId = readStr(payload, 'orderId');
    if (status === 'FILLED') {
      return {
        eventType: 'ORDER_FILLED',
        userId,
        isOrderEvent: true,
        emailSubject: `[HAU-CEX] Order Filled: ${side} ${qty} ${symbol}`,
        emailText: `Your ${side} order (${orderId}) for ${qty} ${symbol} has been filled.`,
        data: payload,
      };
    }
    if (status === 'CANCELLED') {
      return {
        eventType: 'ORDER_CANCELLED',
        userId,
        isOrderEvent: true,
        emailSubject: `[HAU-CEX] Order Cancelled: ${side} ${symbol}`,
        emailText: `Your ${side} order (${orderId}) on ${symbol} was cancelled.`,
        data: payload,
      };
    }
    return null;
  }

  if (messageType === 'DepositUpdated' && status === 'CREDITED') {
    const asset = readStr(payload, 'assetSymbol') || readStr(payload, 'asset');
    const amount = readStr(payload, 'amount');
    const txHash = readStr(payload, 'txHash');
    return {
      eventType: 'DEPOSIT_CREDITED',
      userId,
      isOrderEvent: false,
      emailSubject: `[HAU-CEX] Deposit Credited: ${amount} ${asset}`,
      emailText: `Your on-chain deposit of ${amount} ${asset} (TX: ${txHash}) has been credited to your wallet.`,
      data: payload,
    };
  }

  if (messageType === 'WithdrawalUpdated') {
    const asset = readStr(payload, 'assetSymbol');
    const amount = readStr(payload, 'amount');
    if (status === 'COMPLETED') {
      const txHash = readStr(payload, 'txHash', 'manual');
      return {
        eventType: 'WITHDRAWAL_COMPLETED',
        userId,
        isOrderEvent: false,
        emailSubject: `[HAU-CEX] Withdrawal Completed: ${amount} ${asset}`,
        emailText: `Your withdrawal of ${amount} ${asset} was completed (TX: ${txHash}).`,
        data: payload,
      };
    }
    if (status === 'FAILED') {
      const reason = readStr(payload, 'failureReason', 'rejected');
      return {
        eventType: 'WITHDRAWAL_FAILED',
        userId,
        isOrderEvent: false,
        emailSubject: `[HAU-CEX] Withdrawal Failed & Refunded: ${amount} ${asset}`,
        emailText: `Your withdrawal of ${amount} ${asset} failed (${reason}). Your balance has been refunded.`,
        data: payload,
      };
    }
  }

  return null;
}

@Injectable()
export class NotificationDispatcherConsumer
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(NotificationDispatcherConsumer.name);
  private readonly consumerName = `notif-worker-${hostname()}-${process.pid}`;
  private readonly consumerLoop: ManagedStreamConsumer;

  constructor(
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    private readonly prisma: PrismaService,
    private readonly webhooksService: WebhooksService,
    private readonly emailService: EmailService,
  ) {
    this.consumerLoop = new ManagedStreamConsumer({
      baseRedis: this.redis,
      stream: MARKET_EVENTS_STREAM,
      group: NOTIFICATION_CONSUMER_GROUP,
      consumer: this.consumerName,
      logger: this.logger,
      pendingCount: 20,
      batchCount: 20,
      blockMs: 500,
      idleTickDelayMs: 0,
      reclaimEveryTicks: 20,
      drainFullPelOnReclaim: false,
      onBatch: async (entries) => {
        for (const [msgId, fieldArray] of entries) {
          try {
            await this.handleStreamMessage(fieldArray);
            await this.redis.xack(
              MARKET_EVENTS_STREAM,
              NOTIFICATION_CONSUMER_GROUP,
              msgId,
            );
          } catch (err) {
            this.logger.error(
              `Error dispatching notification msg ${msgId}`,
              err,
            );
          }
        }
      },
    });
  }

  onApplicationBootstrap(): void {
    this.consumerLoop.start();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.consumerLoop.stop();
  }

  async handleStreamMessage(fieldArray: string[]): Promise<void> {
    const fields = parseStreamFieldArray(fieldArray);
    const messageType = fields['messageType'];
    if (
      messageType !== 'OrderUpdated' &&
      messageType !== 'DepositUpdated' &&
      messageType !== 'WithdrawalUpdated'
    ) {
      return;
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(fields['payload'] ?? '{}') as Record<
        string,
        unknown
      >;
    } catch {
      return;
    }

    const mapped = mapNotificationEvent(messageType, payload);
    if (!mapped) return;

    await this.webhooksService
      .dispatchEventForUser(mapped.userId, mapped.eventType, mapped.data)
      .catch((err) => {
        this.logger.warn(
          `Webhook dispatch failed for ${mapped.eventType}: ${err instanceof Error ? err.message : String(err)}`,
        );
      });

    if (this.emailService.isEnabled()) {
      const user = await this.prisma.user.findUnique({
        where: { id: mapped.userId },
        select: {
          email: true,
          preference: { select: { notifOrders: true } },
        },
      });
      const allowOrderEmail = user?.preference?.notifOrders ?? true;
      if (user?.email && (!mapped.isOrderEvent || allowOrderEmail)) {
        await this.emailService.sendNotificationEmail(
          user.email,
          mapped.emailSubject,
          mapped.emailText,
        );
      }
    }
  }
}
