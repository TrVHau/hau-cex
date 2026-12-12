import type { WebhookEventType } from '@hau-cex/shared-types';

export interface MappedNotification {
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

/** Maps a market/private Redis stream event into a webhook + email notification payload. */
export function mapNotificationEvent(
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
