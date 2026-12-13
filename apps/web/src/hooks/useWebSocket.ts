import { useCallback, useEffect } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { authStore } from '../store/authStore';
import { WS_URL } from '../lib/env';
import { applyOrderUpdatedEvent, parseOrderBookUpdateTimestamp } from '../lib/realtimeOrderHelpers';
import { invalidateQueryKeys } from './useApi';
import type {
  Order,
  OrderBook,
  Trade,
  WalletBalance,
  WsOrderBookUpdate,
  WsOrderUpdated,
  WsTradeCreated,
  WsWalletUpdated,
} from '../types';

let sharedSocket: Socket | null = null;
let sharedSocketToken: string | null = null;
let socketRefCount = 0;

function releaseSocketRef(): void {
  socketRefCount--;
  if (socketRefCount <= 0) resetSocketConnection();
}

export function syncSocketAuth(token: string | null = authStore.getAccessToken()): void {
  if (!sharedSocket) {
    sharedSocketToken = token;
    return;
  }
  if (sharedSocketToken === token && sharedSocket.connected) return;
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

function acquireSocket(): Socket {
  socketRefCount++;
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

export function useMarketSocket(symbol: string | undefined) {
  const queryClient = useQueryClient();
  const normalizedSymbol = symbol?.trim().toUpperCase();

  useEffect(() => {
    if (!normalizedSymbol) return;
    const socket = acquireSocket();
    const subscribe = () => socket.emit('market.subscribe', { symbol: normalizedSymbol });
    if (socket.connected) subscribe();

    const handleOrderBook = (data: WsOrderBookUpdate) => {
      if (data.symbol?.toUpperCase() !== normalizedSymbol) return;
      queryClient.setQueryData<OrderBook>(['orderbook', normalizedSymbol], {
        symbol: normalizedSymbol,
        bids: data.bids,
        asks: data.asks,
        timestamp: parseOrderBookUpdateTimestamp(data),
      });
    };

    const handleTrade = (data: WsTradeCreated) => {
      if (data.symbol?.toUpperCase() !== normalizedSymbol) return;
      const tradeId = data.tradeId ?? data.id ?? `${normalizedSymbol}-${Date.now()}`;
      const side = (data.takerSide ?? data.side) === 'SELL' ? 'SELL' : 'BUY';
      const matchedTime = data.matchedAt ?? data.createdAt ?? new Date().toISOString();

      queryClient.setQueryData<Trade[]>(['trades', normalizedSymbol], (old) => {
        if (old?.some((item) => (item.tradeId ?? item.id) === tradeId)) return old;
        const next: Trade = {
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
        return [next, ...(old ?? [])].slice(0, 100);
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
      releaseSocketRef();
    };
  }, [normalizedSymbol, queryClient]);
}

export function useUserSocket(userId: string | undefined) {
  const queryClient = useQueryClient();

  const handleDepositUpdated = useCallback(
    () => invalidateQueryKeys(queryClient, ['deposits'], ['wallets'], ['ledger']),
    [queryClient],
  );

  const handleOrderUpdated = useCallback(
    (data: WsOrderUpdated) => {
      queryClient.setQueryData<Order[]>(['orders', 'active'], (old) => applyOrderUpdatedEvent(old, data));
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
        return old.some((w) => w.asset === data.assetSymbol)
          ? old.map((w) => (w.asset === data.assetSymbol ? updated : w))
          : [...old, updated].sort((a, b) => a.asset.localeCompare(b.asset));
      });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
    },
    [queryClient],
  );

  const handleWithdrawalUpdated = useCallback(
    () => invalidateQueryKeys(queryClient, ['wallets', 'withdrawals'], ['wallets'], ['ledger']),
    [queryClient],
  );

  useEffect(() => {
    if (!userId) return;
    const socket = acquireSocket();
    const subscribe = () => socket.emit('user.subscribe', { userId });
    if (socket.connected) subscribe();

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
      releaseSocketRef();
    };
  }, [userId, handleDepositUpdated, handleOrderUpdated, handleWalletUpdated, handleWithdrawalUpdated]);
}
