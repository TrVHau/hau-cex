import { createHmac } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { PrismaService } from '../../../core/prisma/prisma.service';
import type { EmailService } from '../services/email.service';
import { NotificationDispatcherConsumer } from '../consumers/notification-dispatcher.consumer';
import type { WebhooksService } from '../services/webhooks.service';
import {
  assertResolvedWebhookSafe,
  assertSafeWebhookUrl,
  signWebhookPayload,
} from '../helpers/webhook-security.helper';

describe('NotificationsModule — Webhooks, HMAC, SSRF & Email (P4-7C)', () => {
  it('blocks private/loopback webhook URLs unless private allowlist enabled and verifies HMAC-SHA256 signature', () => {
    const prevEnv = process.env['NODE_ENV'];
    const prevAllow = process.env['WEBHOOK_ALLOW_PRIVATE_URLS'];
    process.env['NODE_ENV'] = 'production';
    process.env['WEBHOOK_ALLOW_PRIVATE_URLS'] = 'false';

    try {
      expect(() =>
        assertSafeWebhookUrl('http://127.0.0.1:8080/hook'),
      ).toThrow();
      expect(() =>
        assertSafeWebhookUrl('http://localhost:3000/hook'),
      ).toThrow();
      expect(() =>
        assertSafeWebhookUrl('http://169.254.169.254/latest'),
      ).toThrow();
      expect(() => assertSafeWebhookUrl('ftp://example.com/hook')).toThrow();
      expect(() =>
        assertSafeWebhookUrl('https://user:pass@example.com/hook'),
      ).toThrow();

      const safe = assertSafeWebhookUrl('https://hooks.example.com/cex');
      expect(safe.hostname).toBe('hooks.example.com');

      const body = JSON.stringify({ event: 'ORDER_FILLED' });
      const sig = signWebhookPayload('whsec_test_123', '1700000000000', body);
      const expected = createHmac('sha256', 'whsec_test_123')
        .update(`1700000000000.${body}`)
        .digest('hex');
      expect(sig).toBe(expected);
    } finally {
      process.env['NODE_ENV'] = prevEnv;
      process.env['WEBHOOK_ALLOW_PRIVATE_URLS'] = prevAllow;
    }
  });

  it('dispatches webhooks and respects notifOrders preference for emails', async () => {
    const dispatchEventForUser = jest.fn().mockResolvedValue(undefined);
    const sendNotificationEmail = jest.fn().mockResolvedValue(true);
    const findUniqueUser = jest
      .fn()
      .mockResolvedValueOnce({
        email: 'trader@haucex.com',
        preference: { notifOrders: false },
      })
      .mockResolvedValueOnce({
        email: 'trader@haucex.com',
        preference: { notifOrders: false },
      });

    const consumer = new NotificationDispatcherConsumer(
      {} as Redis,
      { user: { findUnique: findUniqueUser } } as unknown as PrismaService,
      { dispatchEventForUser } as unknown as WebhooksService,
      {
        isEnabled: () => true,
        sendNotificationEmail,
      } as unknown as EmailService,
    );

    // 1) Order filled -> webhook dispatched, email skipped due to notifOrders=false
    await consumer.handleStreamMessage([
      'messageType',
      'OrderUpdated',
      'payload',
      JSON.stringify({
        userId: 'user-1',
        orderId: 'ord-1',
        symbol: 'BTC_USDT',
        side: 'BUY',
        status: 'FILLED',
        filledQuantity: '0.25',
      }),
    ]);

    expect(dispatchEventForUser).toHaveBeenCalledWith(
      'user-1',
      'ORDER_FILLED',
      expect.objectContaining({ orderId: 'ord-1' }),
    );
    expect(sendNotificationEmail).not.toHaveBeenCalled();

    // 2) Withdrawal completed -> BOTH webhook & transactional email sent regardless of notifOrders
    await consumer.handleStreamMessage([
      'messageType',
      'WithdrawalUpdated',
      'payload',
      JSON.stringify({
        userId: 'user-1',
        withdrawalId: 'wd-1',
        assetSymbol: 'USDT',
        amount: '500',
        status: 'COMPLETED',
        txHash: '0xabc',
      }),
    ]);

    expect(dispatchEventForUser).toHaveBeenCalledWith(
      'user-1',
      'WITHDRAWAL_COMPLETED',
      expect.objectContaining({ withdrawalId: 'wd-1' }),
    );
    expect(sendNotificationEmail).toHaveBeenCalledWith(
      'trader@haucex.com',
      expect.stringContaining('Withdrawal Completed'),
      expect.stringContaining('500 USDT'),
    );
  });

  it('blocks DNS hostnames resolving to loopback or private IPs in assertResolvedWebhookSafe', async () => {
    const prevEnv = process.env['NODE_ENV'];
    const prevAllow = process.env['WEBHOOK_ALLOW_PRIVATE_URLS'];
    process.env['NODE_ENV'] = 'production';
    process.env['WEBHOOK_ALLOW_PRIVATE_URLS'] = 'false';

    const lookupMock = jest
      .fn()
      .mockResolvedValueOnce([{ address: '127.0.0.1' }]);

    try {
      let thrown: unknown;
      try {
        await assertResolvedWebhookSafe(
          'https://127.0.0.1.nip.io/hook',
          lookupMock,
        );
      } catch (err) {
        thrown = err;
      }
      expect(thrown).toBeInstanceOf(Error);
      expect(JSON.stringify(thrown)).toMatch(
        /restricted private or loopback IP/i,
      );
      expect(lookupMock).toHaveBeenCalledWith('127.0.0.1.nip.io', {
        all: true,
      });
    } finally {
      process.env['NODE_ENV'] = prevEnv;
      process.env['WEBHOOK_ALLOW_PRIVATE_URLS'] = prevAllow;
    }
  });
});
