import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pause, Pencil, Play, Plus } from 'lucide-react';
import Decimal from 'decimal.js';
import { adminApi } from '../../api/admin';
import { invalidateQueryKeys } from '../../hooks/useApi';
import { Badge, Button, Card, EmptyTableRow, LoadingState, PairIcon } from '../ui';
import { parseApiError } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { AdminMarket } from '../../types';
import { MarketFormModal, type MarketFormState } from './MarketFormModal';

interface AdminMarketsTabProps {
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

const DEFAULT_MARKET_FORM: MarketFormState = {
  mode: 'create',
  baseAssetSymbol: '',
  quoteAssetSymbol: 'USDT',
  pricePrecision: '2',
  quantityPrecision: '4',
  tickSize: '0.01',
  stepSize: '0.0001',
  minQuantity: '0.001',
  minNotional: '5',
  makerFeeRate: '0.001',
  takerFeeRate: '0.001',
};

function formatFeePercent(rate: string): string {
  try {
    return `${new Decimal(rate).mul(100).toFixed(2)}%`;
  } catch {
    return rate;
  }
}

export function AdminMarketsTab({ onSuccess, onError }: AdminMarketsTabProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [formState, setFormState] = useState<MarketFormState | null>(null);

  const { data: markets, isLoading: loadingMarkets } = useQuery({
    queryKey: ['admin', 'markets'],
    queryFn: () => adminApi.getMarkets(),
  });

  const refreshMarkets = () =>
    invalidateQueryKeys(queryClient, ['admin', 'markets'], ['markets'], ['admin', 'audit-logs']);

  const openMarket = useMutation({
    mutationFn: (id: string) => adminApi.openMarket(id),
    onSuccess: () => {
      refreshMarkets();
      onSuccess(t('admin.mktOpenedMsg'));
    },
    onError: (err) => onError(parseApiError(err)),
  });

  const suspendMarket = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      adminApi.suspendMarket(id, reason),
    onSuccess: () => {
      refreshMarkets();
      onSuccess(t('admin.mktSuspendedMsg'));
    },
    onError: (err) => onError(parseApiError(err)),
  });

  const saveMarket = useMutation({
    mutationFn: async (state: MarketFormState) => {
      if (state.mode === 'create') {
        return adminApi.createMarket({
          baseAssetSymbol: state.baseAssetSymbol.trim().toUpperCase(),
          quoteAssetSymbol: state.quoteAssetSymbol.trim().toUpperCase(),
          pricePrecision: Number(state.pricePrecision),
          quantityPrecision: Number(state.quantityPrecision),
          tickSize: state.tickSize.trim(),
          stepSize: state.stepSize.trim(),
          minQuantity: state.minQuantity.trim(),
          minNotional: state.minNotional.trim(),
          makerFeeRate: state.makerFeeRate.trim(),
          takerFeeRate: state.takerFeeRate.trim(),
        });
      }
      return adminApi.updateMarket(state.marketId!, {
        pricePrecision: Number(state.pricePrecision),
        quantityPrecision: Number(state.quantityPrecision),
        minQuantity: state.minQuantity.trim(),
        minNotional: state.minNotional.trim(),
        makerFeeRate: state.makerFeeRate.trim(),
        takerFeeRate: state.takerFeeRate.trim(),
      });
    },
    onSuccess: (_, state) => {
      refreshMarkets();
      setFormState(null);
      onSuccess(
        state.mode === 'create'
          ? t('admin.mktCreatedMsg', {
              symbol: `${state.baseAssetSymbol.toUpperCase()}_${state.quoteAssetSymbol.toUpperCase()}`,
            })
          : t('admin.mktUpdatedMsg', { symbol: state.symbol ?? '' }),
      );
    },
    onError: (err) => onError(parseApiError(err)),
  });

  const openEdit = (market: AdminMarket) => {
    setFormState({
      mode: 'edit',
      marketId: market.id,
      symbol: market.symbol,
      baseAssetSymbol: market.baseAsset,
      quoteAssetSymbol: market.quoteAsset,
      pricePrecision: String(market.pricePrecision),
      quantityPrecision: String(market.quantityPrecision),
      tickSize: market.tickSize,
      stepSize: market.stepSize,
      minQuantity: market.minQuantity,
      minNotional: market.minNotional,
      makerFeeRate: market.makerFeeRate,
      takerFeeRate: market.takerFeeRate,
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!formState) return;
    saveMarket.mutate(formState);
  };

  return (
    <>
      <Card
        title={t('admin.marketsTitle')}
        noPadding
        action={
          <Button
            variant="primary"
            size="xs"
            onClick={() => setFormState({ ...DEFAULT_MARKET_FORM })}
          >
            <Plus className="w-3.5 h-3.5" />
            {t('admin.createMarket')}
          </Button>
        }
      >
        {loadingMarkets ? (
          <LoadingState />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[#848e9c] border-b border-[#232933] text-left bg-[#111419]">
                  <th className="py-3 px-4 font-medium">{t('admin.mktColPair')}</th>
                  <th className="py-3 px-4 font-medium">BASE / QUOTE</th>
                  <th className="py-3 px-4 font-medium text-right">{t('admin.mktColFees')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('admin.mktColMin')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('admin.mktColTickStep')}</th>
                  <th className="py-3 px-4 font-medium">{t('admin.wdColStatus')}</th>
                  <th className="py-3 px-4 font-medium text-right">{t('admin.wdColAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c212a]">
                {(markets ?? []).length === 0 ? (
                  <EmptyTableRow colSpan={7} message={t('admin.mktEmpty')} />
                ) : (
                  (markets ?? []).map((market) => (
                    <tr key={market.id} className="hover:bg-[#1a1e26] transition-colors">
                      <td className="py-3 px-4 font-semibold text-white">
                        <div className="flex items-center gap-2.5">
                          <PairIcon
                            baseAsset={market.baseAsset}
                            quoteAsset={market.quoteAsset}
                            size="sm"
                          />
                          <span>{market.symbol}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[#eaecef]">
                        {market.baseAsset} / {market.quoteAsset}
                      </td>
                      <td className="py-3 px-4 text-right font-numeric text-[#eaecef]">
                        {formatFeePercent(market.makerFeeRate)} /{' '}
                        {formatFeePercent(market.takerFeeRate)}
                      </td>
                      <td className="py-3 px-4 text-right font-numeric text-[#848e9c]">
                        {market.minQuantity} / ${market.minNotional}
                      </td>
                      <td className="py-3 px-4 text-right font-numeric text-[#848e9c]">
                        {market.tickSize} / {market.stepSize}
                      </td>
                      <td className="py-3 px-4">
                        {market.status === 'READY' ? (
                          <Badge variant="green">READY</Badge>
                        ) : market.status === 'SUSPENDED' ? (
                          <Badge variant="red">SUSPENDED</Badge>
                        ) : (
                          <Badge variant="yellow">{market.status}</Badge>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex gap-1.5 justify-end">
                          <Button variant="secondary" size="xs" onClick={() => openEdit(market)}>
                            <Pencil className="w-3 h-3" />
                            {t('common.edit')}
                          </Button>
                          {market.status === 'SUSPENDED' && (
                            <Button
                              variant="buy"
                              size="xs"
                              onClick={() => openMarket.mutate(market.id)}
                              isLoading={openMarket.isPending && openMarket.variables === market.id}
                            >
                              <Play className="w-3 h-3" />
                              {t('admin.mktReopenBtn')}
                            </Button>
                          )}
                          {market.status === 'READY' && (
                            <Button
                              variant="danger"
                              size="xs"
                              onClick={() => {
                                const reason = window.prompt(
                                  t('admin.mktSuspendPrompt', { symbol: market.symbol }),
                                );
                                if (reason !== null) {
                                  suspendMarket.mutate({
                                    id: market.id,
                                    reason: reason.trim() || undefined,
                                  });
                                }
                              }}
                              isLoading={
                                suspendMarket.isPending && suspendMarket.variables?.id === market.id
                              }
                            >
                              <Pause className="w-3 h-3" />
                              {t('admin.mktSuspendBtn')}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {formState && (
        <MarketFormModal
          formState={formState}
          isSubmitting={saveMarket.isPending}
          onChange={setFormState}
          onClose={() => setFormState(null)}
          onSubmit={handleSubmit}
        />
      )}
    </>
  );
}
