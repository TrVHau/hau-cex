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
  getBlockingStreamClient,
  MARKET_EVENTS_STREAM,
  parseStreamFieldArray,
  runRedisStreamConsumer,
} from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { mapNotificationEvent } from '../helpers/notification-event-mapper.helper';
import { EmailService } from '../services/email.service';
import { WebhooksService } from '../services/webhooks.service';

const NOTIFICATION_CONSUMER_GROUP = 'notification-dispatcher-v1';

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
    await runRedisStreamConsumer({
      baseRedis: this.redis,
      getStreamReader: () => this.getStreamReader(),
      stream: MARKET_EVENTS_STREAM,
      group: NOTIFICATION_CONSUMER_GROUP,
      consumer: this.consumerName,
      logger: this.logger,
      isRunning: () => this.running,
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
