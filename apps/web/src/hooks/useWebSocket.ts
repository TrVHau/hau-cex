import { useEffect, useRef, useCallback } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { authStore } from '../store/authStore';
import {
  applyOrderUpdatedEvent,
  parseOrderBookUpdateTimestamp,
} from '../lib/realtimeOrderHelpers';
import type {
  WsOrderBookUpdate,
  WsTradeCreated,
  WsDepositUpdated,
  WsOrderUpdated,
  WsWalletUpdated,
  WsWithdrawalUpdated,
  Order,
  OrderBook,
  Trade,
  WalletBalance,
} from '../types';

const rawUrl = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000';
const WS_URL = rawUrl.replace(/\/api\/v1\/?$/, '');

let sharedSocket: Socket | null = null;
let sharedSocketToken: string | null = null;
let socketRefCount = 0;

export function syncSocketAuth(token: string | null = authStore.getAccessToken()): void {
  if (!sharedSocket) {
    sharedSocketToken = token;
    return;
  }
  if (sharedSocketToken === token && sharedSocket.connected) {
    return;
  }
  sharedSocketToken = token;
  sharedSocket.auth = token ? { token } : {};
  if (sharedSocket.connected || sharedSocket.active) {
    sharedSocket.disconnect().connect();
  }
}

export function resetSocketConnection(): void {
  if (sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }
  sharedSocketToken = null;
  socketRefCount = 0;
}

function getSocket(): Socket {
  const token = authStore.getAccessToken();
  if (!sharedSocket) {
    sharedSocketToken = token;
    sharedSocket = io(`${WS_URL}/ws`, {
      auth: token ? { token } : undefined,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
      reconnectionAttempts: 10,
      transports: ['websocket', 'polling'],
    });
  } else if (sharedSocketToken !== token) {
    syncSocketAuth(token);
  }
  return sharedSocket;
}

/**
 * Hook kết nối WebSocket cho một market cụ thể.
 * - Subscribe vào room `market:{symbol}` (kể cả khi reconnect)
 * - Cập nhật TanStack Query cache khi nhận event
 */
export function useMarketSocket(symbol: string | undefined) {
  const queryClient = useQueryClient();
  const socketRef = useRef<Socket | null>(null);
  const normalizedSymbol = symbol?.trim().toUpperCase();

  useEffect(() => {
    if (!normalizedSymbol) return;

    socketRefCount++;
    const socket = getSocket();
    socketRef.current = socket;

    const subscribe = () => {
      socket.emit('market.subscribe', { symbol: normalizedSymbol });
    };

    if (socket.connected) {
      subscribe();
    }

    // ─── orderbook.update ─────────────────────────────────────────────
    const handleOrderBook = (data: WsOrderBookUpdate) => {
      if (data.symbol?.toUpperCase() !== normalizedSymbol) return;
      // Trực tiếp set cache từ WS payload (server đã tính toán)
      queryClient.setQueryData<OrderBook>(['orderbook', normalizedSymbol], {
        symbol: normalizedSymbol,
        bids: data.bids,
        asks: data.asks,
        timestamp: parseOrderBookUpdateTimestamp(data),
      });
    };

    // ─── trade.created ────────────────────────────────────────────────
    const handleTrade = (data: WsTradeCreated) => {
      if (data.symbol?.toUpperCase() !== normalizedSymbol) return;
      const tradeId = data.tradeId ?? data.id ?? `${normalizedSymbol}-${Date.now()}`;
      const side = data.takerSide ?? data.side ?? 'BUY';
      const matchedTime = data.matchedAt ?? data.createdAt ?? new Date().toISOString();

      // Prepend trade mới vào cache, giữ tối đa 100 (tránh trùng ID)
      queryClient.setQueryData<Trade[]>(['trades', normalizedSymbol], (old) => {
        if (old?.some((item) => (item.tradeId ?? item.id) === tradeId)) {
          return old;
        }
        const newTrade: Trade = {
          id: tradeId,
          tradeId,
          symbol: normalizedSymbol,
          price: data.price,
          quantity: data.quantity,
          side,
          takerSide: side,
          createdAt: matchedTime,
          matchedAt: matchedTime,
        };
        return [newTrade, ...(old ?? [])].slice(0, 100);
      });
    };

    socket.on('connect', subscribe);
    socket.on('orderbook.update', handleOrderBook);
    socket.on('trade.created', handleTrade);

    return () => {
      socket.emit('market.unsubscribe', { symbol: normalizedSymbol });
      socket.off('connect', subscribe);
      socket.off('orderbook.update', handleOrderBook);
      socket.off('trade.created', handleTrade);
      socketRefCount--;
      if (socketRefCount <= 0) {
        sharedSocket?.disconnect();
        sharedSocket = null;
        sharedSocketToken = null;
        socketRefCount = 0;
      }
    };
  }, [normalizedSymbol, queryClient]);

  return socketRef;
}

/**
 * Hook subscribe vào user-specific events (deposit, order, wallet, withdrawal)
 */
export function useUserSocket(userId: string | undefined) {
  const queryClient = useQueryClient();

  const handleDepositUpdated = useCallback(
    (data: WsDepositUpdated) => {
      void data;
      void queryClient.invalidateQueries({ queryKey: ['deposits'] });
      void queryClient.invalidateQueries({ queryKey: ['wallets'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
    [queryClient],
  );

  const handleOrderUpdated = useCallback(
    (data: WsOrderUpdated) => {
      queryClient.setQueryData<Order[]>(['orders', 'active'], (old) =>
        applyOrderUpdatedEvent(old, data),
      );

      void queryClient.invalidateQueries({ queryKey: ['orders'], exact: true });
      void queryClient.invalidateQueries({ queryKey: ['orders', 'paginated'] });
      if (data.status === 'FILLED' || data.status === 'PARTIALLY_FILLED') {
        void queryClient.invalidateQueries({ queryKey: ['orders', 'my-trades'] });
      }
    },
    [queryClient],
  );

  const handleWalletUpdated = useCallback(
    (data: WsWalletUpdated) => {
      queryClient.setQueryData<WalletBalance[]>(['wallets'], (old) => {
        if (!old) return old;
        const updated: WalletBalance = {
          asset: data.assetSymbol,
          available: data.availableBalance,
          locked: data.lockedBalance,
          total: data.totalBalance,
        };
        const exists = old.some((w) => w.asset === data.assetSymbol);
        if (!exists) {
          return [...old, updated].sort((a, b) => a.asset.localeCompare(b.asset));
        }
        return old.map((w) => (w.asset === data.assetSymbol ? updated : w));
      });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
    [queryClient],
  );

  const handleWithdrawalUpdated = useCallback(
    (data: WsWithdrawalUpdated) => {
      void data;
      void queryClient.invalidateQueries({ queryKey: ['wallets', 'withdrawals'] });
      void queryClient.invalidateQueries({ queryKey: ['wallets'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
    [queryClient],
  );

  useEffect(() => {
    if (!userId) return;

    socketRefCount++;
    const socket = getSocket();

    const subscribe = () => {
      socket.emit('user.subscribe', { userId });
    };

    if (socket.connected) {
      subscribe();
    }

    socket.on('connect', subscribe);
    socket.on('deposit.updated', handleDepositUpdated);
    socket.on('order.updated', handleOrderUpdated);
    socket.on('wallet.updated', handleWalletUpdated);
    socket.on('withdrawal.updated', handleWithdrawalUpdated);

    return () => {
      socket.off('connect', subscribe);
      socket.off('deposit.updated', handleDepositUpdated);
      socket.off('order.updated', handleOrderUpdated);
      socket.off('wallet.updated', handleWalletUpdated);
      socket.off('withdrawal.updated', handleWithdrawalUpdated);
      socketRefCount--;
      if (socketRefCount <= 0) {
        sharedSocket?.disconnect();
        sharedSocket = null;
        sharedSocketToken = null;
        socketRefCount = 0;
      }
    };
  }, [
    userId,
    handleDepositUpdated,
    handleOrderUpdated,
    handleWalletUpdated,
    handleWithdrawalUpdated,
  ]);
}
