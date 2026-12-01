import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  createChart,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import Decimal from 'decimal.js';
import { useKlines, useRecentTrades } from '../../hooks/useApi';
import { formatPrice } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';

interface CandlestickChartProps {
  symbol: string;
  timeframe: '1M' | '5M' | '15M' | '1H' | '4H' | '1D' | '1W';
  currentPrice: string;
  tickSize?: string;
}

interface FormattedCandle {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export function CandlestickChart({
  symbol,
  timeframe,
  currentPrice,
  tickSize = '0.01',
}: CandlestickChartProps) {
  const { data: rawKlines = [] } = useKlines(symbol, timeframe.toLowerCase());
  const { data: recentTrades = [] } = useRecentTrades(symbol);
  const { t } = useI18n();

  const chartWrapRef = useRef<HTMLDivElement>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const chartRef = useRef<ReturnType<typeof createChart> | null>(null);
  const [hoveredCandle, setHoveredCandle] = useState<FormattedCandle | null>(null);

  const intervalMs = useMemo(() => {
    const map: Record<string, number> = {
      '1M': 60 * 1000,
      '5M': 5 * 60 * 1000,
      '15M': 15 * 60 * 1000,
      '1H': 60 * 60 * 1000,
      '4H': 4 * 60 * 60 * 1000,
      '1D': 24 * 60 * 60 * 1000,
      '1W': 7 * 24 * 60 * 60 * 1000,
    };
    return map[timeframe] || 15 * 60 * 1000;
  }, [timeframe]);

  const pricePrecision = useMemo(() => {
    try {
      return Math.min(8, Math.max(2, new Decimal(tickSize).decimalPlaces()));
    } catch {
      return 2;
    }
  }, [tickSize]);

  const minMove = useMemo(() => {
    const parsed = parseFloat(tickSize);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0.01;
  }, [tickSize]);

  // Chỉ tổng hợp nến từ dữ liệu khớp lệnh thật — tuyệt đối không sinh nến giả
  const candles = useMemo<FormattedCandle[]>(() => {
    const bucketMap = new Map<number, FormattedCandle>();

    for (const k of rawKlines ?? []) {
      const sec = Math.floor(k.time / 1000);
      const open = parseFloat(k.open);
      const high = parseFloat(k.high);
      const low = parseFloat(k.low);
      const close = parseFloat(k.close);
      const volume = parseFloat(k.volume);
      if (!Number.isFinite(open) || !Number.isFinite(close)) continue;
      bucketMap.set(sec, {
        time: sec as UTCTimestamp,
        open,
        high,
        low,
        close,
        volume: Number.isFinite(volume) ? volume : 0,
      });
    }

    if (recentTrades.length > 0) {
      const ascending = [...recentTrades].reverse();
      for (const tr of ascending) {
        const price = parseFloat(tr.price);
        const qty = parseFloat(tr.quantity);
        const rawTs = tr.matchedAt ?? tr.createdAt ?? tr.time;
        const ts = rawTs ? new Date(rawTs).getTime() : NaN;
        if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(ts)) continue;
        const bucketSec = Math.floor((Math.floor(ts / intervalMs) * intervalMs) / 1000);
        const existing = bucketMap.get(bucketSec);
        if (!existing) {
          bucketMap.set(bucketSec, {
            time: bucketSec as UTCTimestamp,
            open: price,
            high: price,
            low: price,
            close: price,
            volume: Number.isFinite(qty) ? qty : 0,
          });
        } else {
          existing.high = Math.max(existing.high, price);
          existing.low = Math.min(existing.low, price);
          existing.close = price;
        }
      }
    }

    return Array.from(bucketMap.values()).sort((a, b) => Number(a.time) - Number(b.time));
  }, [rawKlines, recentTrades, intervalMs]);

  useEffect(() => {
    const container = chartWrapRef.current;
    if (!container) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#0e1116' },
        textColor: '#848e9c',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#1c212a' },
        horzLines: { color: '#1c212a' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
      },
      rightPriceScale: {
        borderColor: '#232933',
      },
      timeScale: {
        borderColor: '#232933',
        timeVisible: true,
        secondsVisible: false,
      },
      width: container.clientWidth || 640,
      height: 240,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#0ecb81',
      downColor: '#f6465d',
      borderUpColor: '#0ecb81',
      borderDownColor: '#f6465d',
      wickUpColor: '#0ecb81',
      wickDownColor: '#f6465d',
      priceFormat: {
        type: 'price',
        precision: pricePrecision,
        minMove,
      },
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: {
        top: 0.78,
        bottom: 0,
      },
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 0) {
          chart.applyOptions({ width: w });
        }
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      chart.remove();
    };
  }, [pricePrecision, minMove]);

  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries) return;

    candleSeries.setData(
      candles.map((c) => ({
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    );
    volumeSeries.setData(
      candles.map((c) => ({
        time: c.time,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(14, 203, 129, 0.35)' : 'rgba(246, 70, 93, 0.35)',
      })),
    );

    if (candles.length > 0) {
      chart.timeScale().fitContent();
    }

    const byTime = new Map<number, FormattedCandle>();
    for (const c of candles) {
      byTime.set(Number(c.time), c);
    }

    const handler = (param: { time?: unknown }) => {
      if (typeof param.time === 'number') {
        setHoveredCandle(byTime.get(param.time) ?? null);
      } else {
        setHoveredCandle(null);
      }
    };
    chart.subscribeCrosshairMove(handler);
    return () => {
      chart.unsubscribeCrosshairMove(handler);
    };
  }, [candles]);

  const activeCandle = hoveredCandle ?? (candles.length > 0 ? candles[candles.length - 1] : null);
  const activeChange = activeCandle
    ? ((activeCandle.close - activeCandle.open) / (activeCandle.open || 1)) * 100
    : 0;
  const activeIsGreen = activeCandle ? activeCandle.close >= activeCandle.open : true;

  return (
    <div className="w-full relative bg-[#0e1116] rounded-lg p-2.5 overflow-hidden flex flex-col justify-between select-none">
      {/* Header OHLCV Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-[10px] text-[#848e9c] z-10 font-numeric mb-1.5">
        <span className="font-semibold text-[#eaecef]">
          {symbol.replace('_', '/')} • {timeframe} • TradingView Lightweight Charts
        </span>
        {activeCandle && (
          <div className="flex items-center gap-2.5">
            <span>
              O: <strong className="text-white">{formatPrice(activeCandle.open.toFixed(pricePrecision), tickSize)}</strong>
            </span>
            <span>
              H: <strong className="text-white">{formatPrice(activeCandle.high.toFixed(pricePrecision), tickSize)}</strong>
            </span>
            <span>
              L: <strong className="text-white">{formatPrice(activeCandle.low.toFixed(pricePrecision), tickSize)}</strong>
            </span>
            <span>
              C:{' '}
              <strong className={activeIsGreen ? 'text-[#0ecb81]' : 'text-[#f6465d]'}>
                {formatPrice(activeCandle.close.toFixed(pricePrecision), tickSize)}
              </strong>
            </span>
            <span className={activeIsGreen ? 'text-[#0ecb81]' : 'text-[#f6465d]'}>
              ({activeIsGreen ? '+' : ''}
              {activeChange.toFixed(2)}%)
            </span>
            <span>
              Vol: <strong className="text-white">{activeCandle.volume.toFixed(4)}</strong>
            </span>
          </div>
        )}
      </div>

      {/* Lightweight Chart Container */}
      <div className="relative w-full h-60">
        <div ref={chartWrapRef} className="w-full h-full" />
        {candles.length === 0 && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#0e1116]/90 text-xs text-[#848e9c] border border-dashed border-[#232933] rounded pointer-events-none">
            <div>{t('chart.noTrades')}</div>
            {currentPrice && parseFloat(currentPrice) > 0 && (
              <div className="mt-1 font-numeric text-[#eaecef]">
                Reference Price: {formatPrice(currentPrice, tickSize)}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
