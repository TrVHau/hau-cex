import { useCallback, useEffect, useState } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { depositsApi } from '../api/deposits';
import { marketsApi } from '../api/markets';
import { ordersApi } from '../api/orders';
import { walletsApi } from '../api/wallets';
import { webhooksApi } from '../api/webhooks';
import { generateIdempotencyKey } from '../lib/utils';
import { useIsLoggedIn } from '../store/authStore';
import type {
  AmendOrderRequest,
  CreateDepositIntentRequest,
  CreateTransferRequest,
  CreateWithdrawalRequest,
  CursorPaginatedResponse,
  LedgerBalanceType,
  LedgerEntryType,
  PlaceOcoOrderRequest,
  PlaceOrderRequest,
  WebhookEventType,
} from '../types';

export function invalidateQueryKeys(qc: QueryClient, ...keys: QueryKey[]): void {
  for (const queryKey of keys) {
    void qc.invalidateQueries({ queryKey });
  }
}

export function useInvalidatingMutation<TData, TVariables>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  ...keys: QueryKey[]
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => invalidateQueryKeys(qc, ...keys),
  });
}

export function useCursorInfiniteQuery<T>(options: {
  queryKey: QueryKey;
  queryFn: (cursor: string | undefined) => Promise<CursorPaginatedResponse<T>>;
  enabled?: boolean;
}) {
  return useInfiniteQuery({
    queryKey: options.queryKey,
    queryFn: ({ pageParam }) => options.queryFn(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? (lastPage.nextCursor ?? undefined) : undefined),
    enabled: options.enabled,
  });
}

// ─── Markets ───────────────────────────────────────────────────────────────
export const useMarkets = () =>
  useQuery({ queryKey: ['markets'], queryFn: () => marketsApi.getMarkets(), refetchInterval: 10_000 });

export const useMarket = (symbol: string | undefined) =>
  useQuery({
    queryKey: ['market', symbol],
    queryFn: () => marketsApi.getMarket(symbol!),
    enabled: !!symbol,
    staleTime: 30_000,
  });

export const useTicker = (symbol: string | undefined) =>
  useQuery({
    queryKey: ['ticker', symbol],
    queryFn: () => marketsApi.getTicker(symbol!),
    enabled: !!symbol,
    refetchInterval: 5_000,
  });

export const useOrderBook = (symbol: string | undefined) =>
  useQuery({
    queryKey: ['orderbook', symbol],
    queryFn: () => marketsApi.getOrderBook(symbol!),
    enabled: !!symbol,
    refetchInterval: 1_000,
  });

export const useRecentTrades = (symbol: string | undefined) =>
  useQuery({
    queryKey: ['trades', symbol],
    queryFn: () => marketsApi.getRecentTrades(symbol!),
    enabled: !!symbol,
    refetchInterval: 2_000,
  });

export const useKlines = (symbol: string | undefined, interval = '15m') =>
  useQuery({
    queryKey: ['klines', symbol, interval],
    queryFn: () => marketsApi.getKlines(symbol!, interval),
    enabled: !!symbol,
    refetchInterval: 5_000,
  });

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
  return useQuery({ queryKey: ['orders'], queryFn: () => ordersApi.getOrders(), enabled: isLoggedIn });
}

export function useInfiniteOrders(symbol?: string) {
  const isLoggedIn = useIsLoggedIn();
  return useCursorInfiniteQuery({
    queryKey: ['orders', 'paginated', symbol ?? 'ALL'],
    queryFn: (cursor) => ordersApi.getOrdersPaginated({ symbol, limit: 20, cursor }),
    enabled: isLoggedIn,
  });
}

export function useInfiniteUserTrades(symbol?: string) {
  const isLoggedIn = useIsLoggedIn();
  return useCursorInfiniteQuery({
    queryKey: ['orders', 'my-trades', 'paginated', symbol ?? 'ALL'],
    queryFn: (cursor) => ordersApi.getUserTradesPaginated({ symbol, limit: 25, cursor }),
    enabled: isLoggedIn,
  });
}

export const usePlaceOrder = () =>
  useInvalidatingMutation((data: PlaceOrderRequest) => ordersApi.placeOrder(data, generateIdempotencyKey()), ['orders'], ['wallets']);

export const usePlaceOcoOrder = () =>
  useInvalidatingMutation((data: PlaceOcoOrderRequest) => ordersApi.placeOcoOrder(data, generateIdempotencyKey()), ['orders'], ['wallets']);

export const useCancelOrder = () =>
  useInvalidatingMutation((orderId: string) => ordersApi.cancelOrder(orderId), ['orders'], ['wallets']);

export const useCancelAllOrders = () =>
  useInvalidatingMutation((symbol?: string) => ordersApi.cancelAllOrders(symbol), ['orders'], ['wallets']);

export const useAmendOrder = () =>
  useInvalidatingMutation(
    ({ orderId, data }: { orderId: string; data: AmendOrderRequest }) => ordersApi.amendOrder(orderId, data),
    ['orders'],
    ['wallets'],
  );

// ─── Wallets, Ledger, Deposits, Withdrawals & Transfers ────────────────────
export function useWallets() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({ queryKey: ['wallets'], queryFn: () => walletsApi.getBalances(), enabled: isLoggedIn, refetchInterval: 30_000 });
}

export function useInfiniteLedger(params?: { asset?: string; entryType?: LedgerEntryType; balanceType?: LedgerBalanceType }) {
  const isLoggedIn = useIsLoggedIn();
  return useCursorInfiniteQuery({
    queryKey: ['ledger', 'paginated', params?.asset, params?.entryType, params?.balanceType],
    queryFn: (cursor) => walletsApi.getLedgerPaginated({ ...params, limit: 25, cursor }),
    enabled: isLoggedIn,
  });
}

export function useDeposits(asset?: string) {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({ queryKey: ['deposits', asset], queryFn: () => depositsApi.getDeposits(asset), enabled: isLoggedIn, refetchInterval: 30_000 });
}

export function useDepositConfig(asset?: string) {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({ queryKey: ['deposits', 'config', asset], queryFn: () => depositsApi.getConfig(asset!), enabled: isLoggedIn && Boolean(asset), retry: false });
}

export const useCreateDepositIntent = () =>
  useInvalidatingMutation((data: CreateDepositIntentRequest) => depositsApi.createIntent(data), ['deposits']);

export function useWithdrawals() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({ queryKey: ['wallets', 'withdrawals'], queryFn: () => walletsApi.getWithdrawals(), enabled: isLoggedIn, refetchInterval: 30_000 });
}

export const useRequestWithdrawal = () =>
  useInvalidatingMutation((data: CreateWithdrawalRequest) => walletsApi.requestWithdrawal(data), ['wallets'], ['ledger'], ['notifications']);

export const useCancelWithdrawal = () =>
  useInvalidatingMutation((id: string) => walletsApi.cancelWithdrawal(id), ['wallets'], ['ledger'], ['notifications']);

export function useTransfers() {
  const isLoggedIn = useIsLoggedIn();
  return useQuery({ queryKey: ['wallets', 'transfers'], queryFn: () => walletsApi.getTransfers(), enabled: isLoggedIn, refetchInterval: 30_000 });
}

export const useTransferInternal = () =>
  useInvalidatingMutation((data: CreateTransferRequest) => walletsApi.transferInternal(data), ['wallets'], ['ledger'], ['notifications']);

// ─── Favorite Markets (localStorage synced) ────────────────────────────────
const FAVORITES_KEY = 'haucex_favorite_markets';
const FAVORITES_EVENT = 'haucex:favorites-updated';
const DEFAULT_FAVORITES = ['BTC_USDT'];

function readStoredFavorites(): string[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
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
      const next = prev.includes(symbol) ? prev.filter((s) => s !== symbol) : [...prev, symbol];
      try {
        window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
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
  return useQuery({ queryKey: ['webhooks'], queryFn: () => webhooksApi.list(), enabled: isLoggedIn });
}

export const useCreateWebhook = () =>
  useInvalidatingMutation(
    (data: { url: string; events: WebhookEventType[]; secret?: string }) => webhooksApi.create(data),
    ['webhooks'],
  );

export const useUpdateWebhook = () =>
  useInvalidatingMutation(
    ({ id, data }: { id: string; data: { url?: string; events?: WebhookEventType[]; isActive?: boolean } }) =>
      webhooksApi.update(id, data),
    ['webhooks'],
  );

export const useDeleteWebhook = () =>
  useInvalidatingMutation((id: string) => webhooksApi.remove(id), ['webhooks']);

export const useTestWebhook = () =>
  useInvalidatingMutation((id: string) => webhooksApi.testPing(id), ['webhooks']);
