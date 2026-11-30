import { useEffect, useRef, useCallback } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { authStore } from '../store/authStore';
import type { WsOrderBookUpdate, WsTradeCreated, WsDepositUpdated, OrderBook, Trade } from '../types';

const rawUrl = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000';
const WS_URL = rawUrl.replace(/\/api\/v1\/?$/, '');

let sharedSocket: Socket | null = null;
let socketRefCount = 0;

export function resetSocketConnection(): void {
  if (sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }
  socketRefCount = 0;
}

function getSocket(): Socket {
  if (!sharedSocket) {
    const token = authStore.getAccessToken();
    sharedSocket = io(`${WS_URL}/ws`, {
      auth: token ? { token } : undefined,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
      reconnectionAttempts: 10,
      transports: ['websocket', 'polling'],
    });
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

  useEffect(() => {
    if (!symbol) return;

    socketRefCount++;
    const socket = getSocket();
    socketRef.current = socket;

    const subscribe = () => {
      socket.emit('market.subscribe', { symbol });
    };

    if (socket.connected) {
      subscribe();
    }

    // ─── orderbook.update ─────────────────────────────────────────────
    const handleOrderBook = (data: WsOrderBookUpdate) => {
      if (data.symbol !== symbol) return;
      // Trực tiếp set cache từ WS payload (server đã tính toán)
      queryClient.setQueryData<OrderBook>(['orderbook', symbol], {
        symbol: data.symbol,
        bids: data.bids,
        asks: data.asks,
        timestamp: data.timestamp,
      });
    };

    // ─── trade.created ────────────────────────────────────────────────
    const handleTrade = (data: WsTradeCreated) => {
      if (data.symbol !== symbol) return;
      const tradeId = data.tradeId ?? data.id ?? `${data.symbol}-${Date.now()}`;
      const side = data.takerSide ?? data.side ?? 'BUY';
      const matchedTime = data.matchedAt ?? data.createdAt ?? new Date().toISOString();

      // Prepend trade mới vào cache, giữ tối đa 100 (tránh trùng ID)
      queryClient.setQueryData<Trade[]>(['trades', symbol], (old) => {
        if (old?.some((item) => (item.tradeId ?? item.id) === tradeId)) {
          return old;
        }
        const newTrade: Trade = {
          id: tradeId,
          tradeId,
          symbol: data.symbol,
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
      socket.emit('market.unsubscribe', { symbol });
      socket.off('connect', subscribe);
      socket.off('orderbook.update', handleOrderBook);
      socket.off('trade.created', handleTrade);
      socketRefCount--;
      if (socketRefCount <= 0) {
        sharedSocket?.disconnect();
        sharedSocket = null;
        socketRefCount = 0;
      }
    };
  }, [symbol, queryClient]);

  return socketRef;
}

/**
 * Hook subscribe vào user-specific events (deposit.updated, v.v.)
 */
export function useUserSocket(userId: string | undefined) {
  const queryClient = useQueryClient();

  const handleDepositUpdated = useCallback(
    (data: WsDepositUpdated) => {
      void data;
      // Invalidate deposits query để refetch
      void queryClient.invalidateQueries({ queryKey: ['deposits'] });
      void queryClient.invalidateQueries({ queryKey: ['wallets'] });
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

    return () => {
      socket.off('connect', subscribe);
      socket.off('deposit.updated', handleDepositUpdated);
      socketRefCount--;
      if (socketRefCount <= 0) {
        sharedSocket?.disconnect();
        sharedSocket = null;
        socketRefCount = 0;
      }
    };
  }, [userId, handleDepositUpdated]);
}
