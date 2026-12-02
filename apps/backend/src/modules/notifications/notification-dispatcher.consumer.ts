import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { hostname } from 'node:os';
import { Redis } from 'ioredis';
import {
  closeBlockingStreamClient,
  ensureStreamConsumerGroup,
  getBlockingStreamClient,
  isNoGroupError,
  MARKET_EVENTS_STREAM,
  reclaimStaleStreamMessages,
} from '../../common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { EmailService } from './email.service';
import { type WebhookEventType } from './dto/webhook.dto';
import { WebhooksService } from './webhooks.service';

const NOTIFICATION_CONSUMER_GROUP = 'notification-dispatcher-v1';

interface MappedNotification {
  eventType: WebhookEventType;
  userId: string;
  isOrderEvent: boolean;
  emailSubject: string;
  emailText: string;
  data: Record<string, unknown>;
}

@Injectable()
export class NotificationDispatcherConsumer
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(NotificationDispatcherConsumer.name);
  private readonly consumerName = `notif-worker-${hostname()}-${process.pid}`;
  private running = false;
  private streamReader?: Redis;

  constructor(
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    private readonly prisma: PrismaService,
    private readonly webhooksService: WebhooksService,
    private readonly emailService: EmailService,
  ) {}

  private getStreamReader(): Redis {
    this.streamReader = getBlockingStreamClient(
      this.redis,
      this.logger,
      this.streamReader,
    );
    return this.streamReader;
  }

  onApplicationBootstrap(): void {
    this.running = true;
    void this.consumeLoop();
  }

  onApplicationShutdown(): void {
    this.running = false;
    closeBlockingStreamClient(this.streamReader, this.redis);
  }

  private async consumeLoop(): Promise<void> {
    try {
      await ensureStreamConsumerGroup(
        this.redis,
        MARKET_EVENTS_STREAM,
        NOTIFICATION_CONSUMER_GROUP,
        '0',
      );
    } catch (err) {
      this.logger.error('Failed to create notification consumer group', err);
      return;
    }

    await this.drainPending();

    let ticks = 0;
    while (this.running) {
      try {
        await this.processBatch('>', '500');
        ticks += 1;
        if (ticks >= 20) {
          ticks = 0;
          await this.reclaimAndProcessStale();
        }
      } catch (err) {
        if (!this.running) break;
        if (isNoGroupError(err)) {
          await ensureStreamConsumerGroup(
            this.redis,
            MARKET_EVENTS_STREAM,
            NOTIFICATION_CONSUMER_GROUP,
            '0',
          ).catch(() => undefined);
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }
        this.logger.error('Error in notification dispatcher loop', err);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  private async drainPending(): Promise<void> {
    await this.reclaimAndProcessStale();
    while (this.running) {
      const processed = await this.processBatch('0', undefined);
      if (processed === 0) break;
    }
  }

  private async reclaimAndProcessStale(): Promise<void> {
    const claimed = await reclaimStaleStreamMessages(
      this.redis,
      MARKET_EVENTS_STREAM,
      NOTIFICATION_CONSUMER_GROUP,
      this.consumerName,
    );
    for (const [msgId, fieldArray] of claimed) {
      try {
        await this.handleStreamMessage(fieldArray);
        await this.redis.xack(
          MARKET_EVENTS_STREAM,
          NOTIFICATION_CONSUMER_GROUP,
          msgId,
        );
      } catch (err) {
        this.logger.error(
          `Error processing reclaimed notification msg ${msgId}`,
          err,
        );
      }
    }
  }

  private async processBatch(
    streamId: '>' | '0',
    blockMs?: string,
  ): Promise<number> {
    const args: Array<string> = [
      'GROUP',
      NOTIFICATION_CONSUMER_GROUP,
      this.consumerName,
      'COUNT',
      '20',
    ];
    if (blockMs) {
      args.push('BLOCK', blockMs);
    }
    args.push('STREAMS', MARKET_EVENTS_STREAM, streamId);

    const result = (await this.getStreamReader().xreadgroup(
      ...(args as Parameters<Redis['xreadgroup']>),
    )) as Array<[string, Array<[string, string[]]>]> | null;

    if (!result || !result[0]?.[1]?.length) return 0;

    let count = 0;
    for (const [, messages] of result) {
      for (const [msgId, fieldArray] of messages) {
        count += 1;
        try {
          await this.handleStreamMessage(fieldArray);
          await this.redis.xack(
            MARKET_EVENTS_STREAM,
            NOTIFICATION_CONSUMER_GROUP,
            msgId,
          );
        } catch (err) {
          this.logger.error(`Error dispatching notification msg ${msgId}`, err);
        }
      }
    }
    return count;
  }

  private parseFieldArray(fieldArray: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (let i = 0; i < fieldArray.length; i += 2) {
      out[fieldArray[i]] = fieldArray[i + 1] ?? '';
    }
    return out;
  }

  async handleStreamMessage(fieldArray: string[]): Promise<void> {
    const fields = this.parseFieldArray(fieldArray);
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

    const mapped = this.mapNotificationEvent(messageType, payload);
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

  private readStr(
    payload: Record<string, unknown>,
    key: string,
    fallback = '',
  ): string {
    const val = payload[key];
    if (typeof val === 'string') return val;
    if (typeof val === 'number' || typeof val === 'bigint') return String(val);
    return fallback;
  }

  mapNotificationEvent(
    messageType: string,
    payload: Record<string, unknown>,
  ): MappedNotification | null {
    const userId = this.readStr(payload, 'userId');
    const status = this.readStr(payload, 'status');
    if (!userId || !status) return null;

    if (messageType === 'OrderUpdated') {
      const symbol = this.readStr(payload, 'symbol');
      const side = this.readStr(payload, 'side');
      const qty =
        this.readStr(payload, 'filledQuantity') ||
        this.readStr(payload, 'quantity');
      const orderId = this.readStr(payload, 'orderId');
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
      const asset =
        this.readStr(payload, 'assetSymbol') || this.readStr(payload, 'asset');
      const amount = this.readStr(payload, 'amount');
      const txHash = this.readStr(payload, 'txHash');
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
      const asset = this.readStr(payload, 'assetSymbol');
      const amount = this.readStr(payload, 'amount');
      if (status === 'COMPLETED') {
        const txHash = this.readStr(payload, 'txHash', 'manual');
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
        const reason = this.readStr(payload, 'failureReason', 'rejected');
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
}
