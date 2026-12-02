import { useState, useCallback, useEffect } from 'react';
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { marketsApi } from '../api/markets';
import { ordersApi } from '../api/orders';
import { walletsApi } from '../api/wallets';
import { depositsApi } from '../api/deposits';
import { webhooksApi } from '../api/webhooks';
import { useIsLoggedIn } from '../store/authStore';
import { generateIdempotencyKey } from '../lib/utils';
import type {
  AmendOrderRequest,
  CreateDepositIntentRequest,
  CreateTransferRequest,
  CreateWithdrawalRequest,
  LedgerBalanceType,
  LedgerEntryType,
  PlaceOcoOrderRequest,
  PlaceOrderRequest,
  WebhookEventType,
} from '../types';

// ─── Markets ───────────────────────────────────────────────────────────────
export function useMarkets() {
  return useQuery({
    queryKey: ['markets'],
    queryFn: () => marketsApi.getMarkets(),
    refetchInterval: 10_000,
  });
}

export function useMarket(symbol: string | undefined) {
  return useQuery({
    queryKey: ['market', symbol],
    queryFn: () => marketsApi.getMarket(symbol!),
    enabled: !!symbol,
    staleTime: 30_000,
  });
}

export function useTicker(symbol: string | undefined) {
  return useQuery({
    queryKey: ['ticker', symbol],
    queryFn: () => marketsApi.getTicker(symbol!),
    enabled: !!symbol,
    refetchInterval: 5_000,
  });
}

export function useOrderBook(symbol: string | undefined) {
  return useQuery({
    queryKey: ['orderbook', symbol],
    queryFn: () => marketsApi.getOrderBook(symbol!),
    enabled: !!symbol,
    refetchInterval: 1_000,
  });
}

export function useRecentTrades(symbol: string | undefined) {
  return useQuery({
    queryKey: ['trades', symbol],
    queryFn: () => marketsApi.getRecentTrades(symbol!),
    enabled: !!symbol,
    refetchInterval: 2_000,
  });
}

export function useKlines(symbol: string | undefined, interval = '15m') {
  return useQuery({
    queryKey: ['klines', symbol, interval],
    queryFn: () => marketsApi.getKlines(symbol!, interval),
    enabled: !!symbol,
    refetchInterval: 5_000,
  });
}

// ─── Orders ────────────────────────────────────────────────────────────────
export function useActiveOrders() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({
    queryKey: ['orders', 'active'],
    queryFn: () => ordersApi.getActiveOrders(),
    enabled: isLoggedIn,
    refetchInterval: 30_000,
  });
}

export function useOrders() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({
    queryKey: ['orders'],
    queryFn: () => ordersApi.getOrders(),
    enabled: isLoggedIn,
  });
}

export function useInfiniteOrders(symbol?: string) {
  const isLoggedIn = useIsLoggedIn();
  return useInfiniteQuery({
    queryKey: ['orders', 'paginated', symbol ?? 'ALL'],
    queryFn: ({ pageParam }) =>
      ordersApi.getOrdersPaginated({ symbol, limit: 20, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? (lastPage.nextCursor ?? undefined) : undefined,
    enabled: isLoggedIn,
  });
}

export function useMyTrades(symbol?: string) {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({
    queryKey: ['orders', 'my-trades', symbol ?? 'ALL'],
    queryFn: () => ordersApi.getMyExecutedTrades(symbol),
    enabled: isLoggedIn,
  });
}

export function useInfiniteUserTrades(symbol?: string) {
  const isLoggedIn = useIsLoggedIn();
  return useInfiniteQuery({
    queryKey: ['orders', 'my-trades', 'paginated', symbol ?? 'ALL'],
    queryFn: ({ pageParam }) =>
      ordersApi.getUserTradesPaginated({ symbol, limit: 25, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? (lastPage.nextCursor ?? undefined) : undefined,
    enabled: isLoggedIn,
  });
}

export function usePlaceOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PlaceOrderRequest) =>
      ordersApi.placeOrder(data, generateIdempotencyKey()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['wallets'] });
    },
  });
}

export function usePlaceOcoOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PlaceOcoOrderRequest) =>
      ordersApi.placeOcoOrder(data, generateIdempotencyKey()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['wallets'] });
    },
  });
}

export function useCancelOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) => ordersApi.cancelOrder(orderId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['wallets'] });
    },
  });
}

export function useCancelAllOrders() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (symbol?: string) => ordersApi.cancelAllOrders(symbol),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['wallets'] });
    },
  });
}

export function useAmendOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, data }: { orderId: string; data: AmendOrderRequest }) =>
      ordersApi.amendOrder(orderId, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['wallets'] });
    },
  });
}

// ─── Wallets ───────────────────────────────────────────────────────────────
export function useWallets() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({
    queryKey: ['wallets'],
    queryFn: () => walletsApi.getBalances(),
    enabled: isLoggedIn,
    refetchInterval: 30_000,
  });
}

export function useLedger(params?: {
  asset?: string;
  entryType?: LedgerEntryType;
  balanceType?: LedgerBalanceType;
}) {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({
    queryKey: ['ledger', params?.asset, params?.entryType, params?.balanceType],
    queryFn: () => walletsApi.getLedger(params),
    enabled: isLoggedIn,
  });
}

export function useInfiniteLedger(params?: {
  asset?: string;
  entryType?: LedgerEntryType;
  balanceType?: LedgerBalanceType;
}) {
  const isLoggedIn = useIsLoggedIn();
  return useInfiniteQuery({
    queryKey: ['ledger', 'paginated', params?.asset, params?.entryType, params?.balanceType],
    queryFn: ({ pageParam }) =>
      walletsApi.getLedgerPaginated({ ...params, limit: 25, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? (lastPage.nextCursor ?? undefined) : undefined,
    enabled: isLoggedIn,
  });
}

// ─── Deposits ──────────────────────────────────────────────────────────────
export function useDeposits(asset?: string) {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({
    queryKey: ['deposits', asset],
    queryFn: () => depositsApi.getDeposits(asset),
    enabled: isLoggedIn,
    refetchInterval: 30_000,
  });
}

export function useDepositConfig(asset?: string) {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({
    queryKey: ['deposits', 'config', asset],
    queryFn: () => depositsApi.getConfig(asset!),
    enabled: isLoggedIn && Boolean(asset),
    retry: false,
  });
}

export function useCreateDepositIntent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateDepositIntentRequest) => depositsApi.createIntent(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['deposits'] });
    },
  });
}

// ─── Withdrawals & Internal Transfers ──────────────────────────────────────
export function useWithdrawals() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({
    queryKey: ['wallets', 'withdrawals'],
    queryFn: () => walletsApi.getWithdrawals(),
    enabled: isLoggedIn,
    refetchInterval: 30_000,
  });
}

export function useRequestWithdrawal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateWithdrawalRequest) => walletsApi.requestWithdrawal(data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['wallets'] });
      void qc.invalidateQueries({ queryKey: ['ledger'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useCancelWithdrawal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => walletsApi.cancelWithdrawal(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['wallets'] });
      void qc.invalidateQueries({ queryKey: ['ledger'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useTransfers() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({
    queryKey: ['wallets', 'transfers'],
    queryFn: () => walletsApi.getTransfers(),
    enabled: isLoggedIn,
    refetchInterval: 30_000,
  });
}

export function useTransferInternal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateTransferRequest) => walletsApi.transferInternal(data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['wallets'] });
      void qc.invalidateQueries({ queryKey: ['ledger'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

// ─── Favorite Markets (localStorage synced) ────────────────────────────────
const FAVORITES_STORAGE_KEY = 'haucex_favorite_markets';
const FAVORITES_EVENT = 'haucex:favorites-updated';
const DEFAULT_FAVORITES = ['BTC_USDT'];

function readStoredFavorites(): string[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return DEFAULT_FAVORITES;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : DEFAULT_FAVORITES;
  } catch {
    return DEFAULT_FAVORITES;
  }
}

export function useFavoriteMarkets() {
  const [favorites, setFavorites] = useState<string[]>(readStoredFavorites);

  useEffect(() => {
    const sync = () => setFavorites(readStoredFavorites());
    window.addEventListener('storage', sync);
    window.addEventListener(FAVORITES_EVENT, sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener(FAVORITES_EVENT, sync);
    };
  }, []);

  const toggleFavorite = useCallback((symbol: string) => {
    setFavorites((prev) => {
      const next = prev.includes(symbol)
        ? prev.filter((s) => s !== symbol)
        : [...prev, symbol];
      try {
        window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
        window.dispatchEvent(new Event(FAVORITES_EVENT));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  return { favorites, toggleFavorite };
}

// ─── Webhooks ──────────────────────────────────────────────────────────────
export function useWebhooks() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({
    queryKey: ['webhooks'],
    queryFn: () => webhooksApi.list(),
    enabled: isLoggedIn,
  });
}

export function useCreateWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { url: string; events: WebhookEventType[]; secret?: string }) =>
      webhooksApi.create(data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['webhooks'] });
    },
  });
}

export function useUpdateWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: string;
      data: { url?: string; events?: WebhookEventType[]; isActive?: boolean };
    }) => webhooksApi.update(id, data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['webhooks'] });
    },
  });
}

export function useDeleteWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => webhooksApi.remove(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['webhooks'] });
    },
  });
}

export function useTestWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => webhooksApi.testPing(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['webhooks'] });
    },
  });
}
