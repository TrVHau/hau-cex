import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ValidationException } from '../../../common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { CreateWebhookDto, UpdateWebhookDto } from '../dto/webhook.dto';
import {
  assertSafeWebhookUrl,
  generateWebhookSecret,
} from '../helpers/webhook-security.helper';
import { WebhookDeliveryService } from './webhook-delivery.service';

const MAX_WEBHOOKS_PER_USER = 5;

@Injectable()
export class WebhooksService {
  private readonly delivery: WebhookDeliveryService;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() deliveryService?: WebhookDeliveryService,
  ) {
    this.delivery = deliveryService ?? new WebhookDeliveryService(prisma);
  }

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
    return this.delivery.deliverToSubscription(sub, 'PING', {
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
      subs.map((sub) =>
        this.delivery.deliverToSubscription(sub, eventType, data),
      ),
    );
  }
}
