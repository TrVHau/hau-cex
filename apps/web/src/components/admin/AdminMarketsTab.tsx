import { useState, type FormEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Play, Pause, Plus, Pencil } from 'lucide-react';
import Decimal from 'decimal.js';
import { adminApi } from '../../api/admin';
import { Card, Badge, Button, Spinner, PairIcon, Input } from '../ui';
import { parseApiError } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { AdminMarket } from '../../types';

interface AdminMarketsTabProps {
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

interface MarketFormState {
  mode: 'create' | 'edit';
  marketId?: string;
  symbol?: string;
  baseAssetSymbol: string;
  quoteAssetSymbol: string;
  pricePrecision: string;
  quantityPrecision: string;
  tickSize: string;
  stepSize: string;
  minQuantity: string;
  minNotional: string;
  makerFeeRate: string;
  takerFeeRate: string;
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

  const refreshMarkets = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'markets'] });
    void queryClient.invalidateQueries({ queryKey: ['markets'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
  };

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
          <div className="p-8 flex justify-center">
            <Spinner />
          </div>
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
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[#5e6673]">
                      {t('admin.mktEmpty')}
                    </td>
                  </tr>
                ) : (
                  (markets ?? []).map((market) => (
                    <tr key={market.id} className="hover:bg-[#1a1e26] transition-colors">
                      <td className="py-3 px-4 font-semibold text-white">
                        <div className="flex items-center gap-2.5">
                          <PairIcon baseAsset={market.baseAsset} quoteAsset={market.quoteAsset} size="sm" />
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
                          <Button
                            variant="secondary"
                            size="xs"
                            onClick={() => openEdit(market)}
                          >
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#14171d] border border-[#2b3240] rounded-xl p-5 space-y-3 shadow-2xl"
          >
            <div className="text-sm font-bold text-white">
              {formState.mode === 'create'
                ? t('admin.mktModalCreateTitle')
                : t('admin.mktModalEditTitle', { symbol: formState.symbol ?? '' })}
            </div>

            {formState.mode === 'create' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="BASE ASSET"
                    value={formState.baseAssetSymbol}
                    required
                    placeholder="ETH"
                    onChange={(e) => setFormState({ ...formState, baseAssetSymbol: e.target.value })}
                  />
                  <Input
                    label="QUOTE ASSET"
                    value={formState.quoteAssetSymbol}
                    required
                    placeholder="USDT"
                    onChange={(e) => setFormState({ ...formState, quoteAssetSymbol: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="TICK SIZE"
                    type="number"
                    step="any"
                    min="0"
                    value={formState.tickSize}
                    required
                    onChange={(e) => setFormState({ ...formState, tickSize: e.target.value })}
                  />
                  <Input
                    label="STEP SIZE"
                    type="number"
                    step="any"
                    min="0"
                    value={formState.stepSize}
                    required
                    onChange={(e) => setFormState({ ...formState, stepSize: e.target.value })}
                  />
                </div>
              </>
            )}

            <div className="grid grid-cols-2 gap-3">
              <Input
                label="PRICE PRECISION"
                type="number"
                min="0"
                max="18"
                value={formState.pricePrecision}
                required
                onChange={(e) => setFormState({ ...formState, pricePrecision: e.target.value })}
              />
              <Input
                label="QTY PRECISION"
                type="number"
                min="0"
                max="18"
                value={formState.quantityPrecision}
                required
                onChange={(e) => setFormState({ ...formState, quantityPrecision: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Input
                label="MIN QUANTITY"
                type="number"
                step="any"
                min="0"
                value={formState.minQuantity}
                required
                onChange={(e) => setFormState({ ...formState, minQuantity: e.target.value })}
              />
              <Input
                label="MIN NOTIONAL ($)"
                type="number"
                step="any"
                min="0"
                value={formState.minNotional}
                required
                onChange={(e) => setFormState({ ...formState, minNotional: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Input
                label={t('admin.mktMakerFeeLabel')}
                type="number"
                step="any"
                min="0"
                max="0.1"
                value={formState.makerFeeRate}
                required
                onChange={(e) => setFormState({ ...formState, makerFeeRate: e.target.value })}
              />
              <Input
                label={t('admin.mktTakerFeeLabel')}
                type="number"
                step="any"
                min="0"
                max="0.1"
                value={formState.takerFeeRate}
                required
                onChange={(e) => setFormState({ ...formState, takerFeeRate: e.target.value })}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setFormState(null)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="primary" size="sm" isLoading={saveMarket.isPending}>
                {formState.mode === 'create' ? t('admin.mktSubmitCreate') : t('admin.saveChanges')}
              </Button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
