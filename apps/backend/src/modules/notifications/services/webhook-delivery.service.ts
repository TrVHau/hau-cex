import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  assertResolvedWebhookSafe,
  signWebhookPayload,
} from '../helpers/webhook-security.helper';

const MAX_DELIVERY_ATTEMPTS = 3;
const DELIVERY_TIMEOUT_MS = 5000;

@Injectable()
export class WebhookDeliveryService {
  private readonly logger = new Logger(WebhookDeliveryService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Signs, delivers with SSRF/redirect checks + retries, and persists a WebhookDelivery log. */
  async deliverToSubscription(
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
