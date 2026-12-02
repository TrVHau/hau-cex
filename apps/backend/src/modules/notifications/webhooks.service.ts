import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma';
import { PrismaService } from '../../core/prisma/prisma.service';
import { ValidationException } from '../../common';
import { CreateWebhookDto, UpdateWebhookDto } from './dto/webhook.dto';
import {
  assertResolvedWebhookSafe,
  assertSafeWebhookUrl,
  generateWebhookSecret,
  signWebhookPayload,
} from './webhook-security.helper';

const MAX_WEBHOOKS_PER_USER = 5;
const MAX_DELIVERY_ATTEMPTS = 3;
const DELIVERY_TIMEOUT_MS = 5000;

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(private readonly prisma: PrismaService) {}

  private maskSecret(secret: string): string {
    if (secret.length <= 10) return '********';
    return `${secret.slice(0, 8)}...${secret.slice(-4)}`;
  }

  async listSubscriptions(userId: string) {
    const subs = await this.prisma.webhookSubscription.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: {
        deliveries: {
          orderBy: { deliveredAt: 'desc' },
          take: 5,
          select: {
            id: true,
            eventType: true,
            statusCode: true,
            attemptCount: true,
            lastError: true,
            deliveredAt: true,
          },
        },
      },
    });

    return subs.map((s) => ({
      id: s.id,
      url: s.url,
      secretMasked: this.maskSecret(s.secret),
      events: s.events,
      isActive: s.isActive,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
      recentDeliveries: s.deliveries,
    }));
  }

  async createSubscription(userId: string, dto: CreateWebhookDto) {
    const parsed = assertSafeWebhookUrl(dto.url);
    const existingCount = await this.prisma.webhookSubscription.count({
      where: { userId },
    });
    if (existingCount >= MAX_WEBHOOKS_PER_USER) {
      throw new ValidationException(
        `Maximum ${MAX_WEBHOOKS_PER_USER} webhook subscriptions per user`,
      );
    }

    const secret = dto.secret?.trim() || generateWebhookSecret();
    const created = await this.prisma.webhookSubscription.create({
      data: {
        userId,
        url: parsed.toString(),
        secret,
        events: Array.from(new Set(dto.events)),
        isActive: true,
      },
    });

    return {
      id: created.id,
      url: created.url,
      secret: created.secret,
      secretMasked: this.maskSecret(created.secret),
      events: created.events,
      isActive: created.isActive,
      createdAt: created.createdAt.toISOString(),
    };
  }

  async updateSubscription(userId: string, id: string, dto: UpdateWebhookDto) {
    const existing = await this.prisma.webhookSubscription.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      throw new NotFoundException('Webhook subscription not found');
    }

    const nextUrl =
      dto.url !== undefined
        ? assertSafeWebhookUrl(dto.url).toString()
        : undefined;

    const updated = await this.prisma.webhookSubscription.update({
      where: { id: existing.id },
      data: {
        ...(nextUrl !== undefined && { url: nextUrl }),
        ...(dto.events !== undefined && {
          events: Array.from(new Set(dto.events)),
        }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
    });

    return {
      id: updated.id,
      url: updated.url,
      secretMasked: this.maskSecret(updated.secret),
      events: updated.events,
      isActive: updated.isActive,
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async deleteSubscription(userId: string, id: string) {
    const existing = await this.prisma.webhookSubscription.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Webhook subscription not found');
    }
    await this.prisma.webhookSubscription.delete({ where: { id } });
    return { deleted: true, id };
  }

  async listDeliveries(userId: string, id: string) {
    const existing = await this.prisma.webhookSubscription.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Webhook subscription not found');
    }
    return this.prisma.webhookDelivery.findMany({
      where: { subscriptionId: id },
      orderBy: { deliveredAt: 'desc' },
      take: 20,
    });
  }

  async sendTestPing(userId: string, id: string) {
    const sub = await this.prisma.webhookSubscription.findFirst({
      where: { id, userId },
    });
    if (!sub) {
      throw new NotFoundException('Webhook subscription not found');
    }
    return this.deliverToSubscription(sub, 'PING', {
      message: 'HAU-CEX webhook test ping',
      subscriptionId: sub.id,
      timestamp: new Date().toISOString(),
    });
  }

  async dispatchEventForUser(
    userId: string,
    eventType: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    const subs = await this.prisma.webhookSubscription.findMany({
      where: {
        userId,
        isActive: true,
        events: { has: eventType },
      },
    });
    if (subs.length === 0) return;

    await Promise.all(
      subs.map((sub) => this.deliverToSubscription(sub, eventType, data)),
    );
  }

  private async deliverToSubscription(
    sub: { id: string; url: string; secret: string },
    eventType: string,
    data: Record<string, unknown>,
  ) {
    try {
      await assertResolvedWebhookSafe(sub.url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Blocked webhook URL';
      return this.prisma.webhookDelivery.create({
        data: {
          subscriptionId: sub.id,
          eventType,
          payload: data as Prisma.InputJsonValue,
          statusCode: null,
          attemptCount: 1,
          lastError: msg,
        },
      });
    }

    const envelope = {
      event: eventType,
      timestamp: new Date().toISOString(),
      data,
    };
    const bodyJson = JSON.stringify(envelope);

    let statusCode: number | null = null;
    let lastError: string | null = null;
    let attemptCount = 0;

    for (let attempt = 1; attempt <= MAX_DELIVERY_ATTEMPTS; attempt += 1) {
      attemptCount = attempt;
      const timestampMs = String(Date.now());
      const signature = signWebhookPayload(sub.secret, timestampMs, bodyJson);

      try {
        const res = await fetch(sub.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-HauCex-Event': eventType,
            'X-HauCex-Timestamp': timestampMs,
            'X-HauCex-Signature': `sha256=${signature}`,
          },
          body: bodyJson,
          redirect: 'manual',
          signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
        });
        statusCode = res.status;
        if (res.status >= 300 && res.status < 400) {
          lastError = `HTTP ${res.status} redirect blocked`;
          break;
        }
        if (res.ok) {
          lastError = null;
          break;
        }
        lastError = `HTTP ${res.status}`;
        if (res.status < 500 && res.status !== 429) {
          break;
        }
      } catch (err) {
        statusCode = null;
        lastError = err instanceof Error ? err.message : String(err);
      }

      if (attempt < MAX_DELIVERY_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, attempt * 400));
      }
    }

    if (lastError) {
      this.logger.warn(
        `Webhook delivery failed for sub=${sub.id} event=${eventType}: ${lastError}`,
      );
    }

    return this.prisma.webhookDelivery.create({
      data: {
        subscriptionId: sub.id,
        eventType,
        payload: envelope as Prisma.InputJsonValue,
        statusCode,
        attemptCount,
        lastError,
      },
    });
  }
}
