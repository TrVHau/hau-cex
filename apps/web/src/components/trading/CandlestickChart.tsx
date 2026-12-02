import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  TickMarkType,
  createChart,
  type ISeriesApi,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import Decimal from 'decimal.js';
import { useKlines, useRecentTrades } from '../../hooks/useApi';
import { formatPrice } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import type { Kline, Trade } from '../../types';

interface CandlestickChartProps {
  symbol: string;
  timeframe: '1M' | '5M' | '15M' | '1H' | '4H' | '1D' | '1W';
  currentPrice: string;
  tickSize?: string;
  isFullscreen?: boolean;
  showMA?: boolean;
}

interface FormattedCandle {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const INTERVAL_MS_MAP: Record<CandlestickChartProps['timeframe'], number> = {
  '1M': 60 * 1000,
  '5M': 5 * 60 * 1000,
  '15M': 15 * 60 * 1000,
  '1H': 60 * 60 * 1000,
  '4H': 4 * 60 * 60 * 1000,
  '1D': 24 * 60 * 60 * 1000,
  '1W': 7 * 24 * 60 * 60 * 1000,
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatChartTick(time: Time, tickMarkType: TickMarkType): string | null {
  if (typeof time !== 'number') return null;
  const d = new Date(time * 1000);
  if (tickMarkType === TickMarkType.Year) return String(d.getFullYear());
  if (tickMarkType === TickMarkType.Month) return `${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
  if (tickMarkType === TickMarkType.DayOfMonth) {
    return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
  }
  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return tickMarkType === TickMarkType.TimeWithSeconds
    ? `${hhmm}:${pad2(d.getSeconds())}`
    : hhmm;
}

function formatCrosshairTime(time: Time): string {
  if (typeof time !== 'number') return String(time);
  const d = new Date(time * 1000);
  const datePart = `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
  const timePart = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return d.getSeconds() > 0
    ? `${datePart} ${timePart}:${pad2(d.getSeconds())}`
    : `${datePart} ${timePart}`;
}

function calcMA(candles: FormattedCandle[], period: number): Array<{ time: UTCTimestamp; value: number }> {
  const result: Array<{ time: UTCTimestamp; value: number }> = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close;
    if (i >= period) sum -= candles[i - period].close;
    if (i >= period - 1) {
      result.push({ time: candles[i].time, value: sum / period });
    }
  }
  return result;
}

/**
 * Hợp nhất dữ liệu nến lịch sử từ API với các lệnh khớp realtime mới nhất.
 * Tuyệt đối không sinh nến giả khi sàn chưa có giao dịch.
 */
function mergeCandles(rawKlines: Kline[], recentTrades: Trade[], intervalMs: number): FormattedCandle[] {
  const bucketMap = new Map<number, FormattedCandle>();
  let maxKlineSec = -Infinity;

  for (const k of rawKlines) {
    const sec = Math.floor(k.time / 1000);
    const open = parseFloat(k.open);
    const high = parseFloat(k.high);
    const low = parseFloat(k.low);
    const close = parseFloat(k.close);
    const volume = parseFloat(k.volume);
    if (!Number.isFinite(open) || !Number.isFinite(close) || !Number.isFinite(sec)) continue;
    if (sec > maxKlineSec) maxKlineSec = sec;
    bucketMap.set(sec, {
      time: sec as UTCTimestamp,
      open,
      high: Number.isFinite(high) ? high : open,
      low: Number.isFinite(low) ? low : open,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    });
  }

  if (recentTrades.length > 0) {
    const orderedTrades = recentTrades
      .map((tr, orderIdx) => {
        const price = parseFloat(tr.price);
        const qty = parseFloat(tr.quantity);
        const rawTs = tr.matchedAt ?? tr.createdAt ?? tr.time;
        const ts = rawTs ? new Date(rawTs).getTime() : NaN;
        return { price, qty: Number.isFinite(qty) ? qty : 0, ts, orderIdx };
      })
      .filter((tr) => Number.isFinite(tr.price) && tr.price > 0 && Number.isFinite(tr.ts))
      // Backend returns newest first, so reversing then stably sorting preserves sequence ties
      .reverse()
      .sort((a, b) => a.ts - b.ts);

    const tradeBuckets = new Map<number, FormattedCandle>();
    for (const tr of orderedTrades) {
      const bucketSec = Math.floor((Math.floor(tr.ts / intervalMs) * intervalMs) / 1000);
      const tb = tradeBuckets.get(bucketSec);
      if (!tb) {
        tradeBuckets.set(bucketSec, {
          time: bucketSec as UTCTimestamp,
          open: tr.price,
          high: tr.price,
          low: tr.price,
          close: tr.price,
          volume: tr.qty,
        });
      } else {
        tb.high = Math.max(tb.high, tr.price);
        tb.low = Math.min(tb.low, tr.price);
        tb.close = tr.price;
        tb.volume += tr.qty;
      }
    }

    for (const [bucketSec, tb] of tradeBuckets.entries()) {
      const existing = bucketMap.get(bucketSec);
      if (!existing && (rawKlines.length === 0 || bucketSec > maxKlineSec)) {
        bucketMap.set(bucketSec, tb);
      } else if (existing && bucketSec >= maxKlineSec) {
        existing.high = Math.max(existing.high, tb.high);
        existing.low = Math.min(existing.low, tb.low);
        existing.close = tb.close;
        existing.volume = Math.max(existing.volume, tb.volume);
      }
    }
  }

  return Array.from(bucketMap.values()).sort((a, b) => Number(a.time) - Number(b.time));
}

export function CandlestickChart({
  symbol,
  timeframe,
  currentPrice,
  tickSize = '0.01',
  isFullscreen = false,
  showMA = true,
}: CandlestickChartProps) {
  const { data: rawKlines = [] } = useKlines(symbol, timeframe.toLowerCase());
  const { data: recentTrades = [] } = useRecentTrades(symbol);
  const { t } = useI18n();

  const chartWrapRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ReturnType<typeof createChart> | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ma7SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ma25SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);

  const fittedViewKeyRef = useRef<string | null>(null);
  const viewKey = `${symbol}:${timeframe}`;
  const currentViewKeyRef = useRef<string>(viewKey);

  const [hoverState, setHoverState] = useState<{ viewKey: string; time: number } | null>(null);
  const hoveredTime = hoverState?.viewKey === viewKey ? hoverState.time : null;

  const intervalMs = INTERVAL_MS_MAP[timeframe] ?? 15 * 60 * 1000;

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

  const candles = useMemo(
    () => mergeCandles(rawKlines ?? [], recentTrades ?? [], intervalMs),
    [rawKlines, recentTrades, intervalMs],
  );

  const ma7Data = useMemo(() => calcMA(candles, 7), [candles]);
  const ma25Data = useMemo(() => calcMA(candles, 25), [candles]);

  const candlesByTime = useMemo(() => {
    const map = new Map<number, FormattedCandle>();
    for (const c of candles) map.set(Number(c.time), c);
    return map;
  }, [candles]);

  const ma7ByTime = useMemo(() => {
    const map = new Map<number, number>();
    for (const p of ma7Data) map.set(Number(p.time), p.value);
    return map;
  }, [ma7Data]);

  const ma25ByTime = useMemo(() => {
    const map = new Map<number, number>();
    for (const p of ma25Data) map.set(Number(p.time), p.value);
    return map;
  }, [ma25Data]);

  useEffect(() => {
    fittedViewKeyRef.current = null;
    currentViewKeyRef.current = viewKey;
  }, [viewKey]);

  useEffect(() => {
    const container = chartWrapRef.current;
    if (!container) return;

    const initialW = container.clientWidth || 640;
    const initialH = container.clientHeight || 280;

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
      localization: {
        timeFormatter: formatCrosshairTime,
      },
      rightPriceScale: {
        borderColor: '#232933',
        scaleMargins: {
          top: 0.08,
          bottom: 0.24,
        },
      },
      timeScale: {
        borderColor: '#232933',
        timeVisible: true,
        secondsVisible: timeframe === '1M',
        barSpacing: 12,
        minBarSpacing: 3,
        maxBarSpacing: 22,
        rightOffset: 4,
        tickMarkFormatter: formatChartTick,
      },
      width: initialW,
      height: initialH,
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
      priceScaleId: 'volume',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: {
        top: 0.80,
        bottom: 0,
      },
      visible: false,
    });

    const maSeriesOpts = {
      lineWidth: 1 as const,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    };
    const ma7Series = chart.addSeries(LineSeries, { ...maSeriesOpts, color: '#f5b642' });
    const ma25Series = chart.addSeries(LineSeries, { ...maSeriesOpts, color: '#a855f7' });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    ma7SeriesRef.current = ma7Series;
    ma25SeriesRef.current = ma25Series;

    const handleCrosshair = (param: { time?: unknown }) => {
      setHoverState(
        typeof param.time === 'number'
          ? { viewKey: currentViewKeyRef.current, time: param.time }
          : null,
      );
    };
    chart.subscribeCrosshairMove(handleCrosshair);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w > 0 && h > 0) {
          chart.resize(w, h);
        }
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      chart.unsubscribeCrosshairMove(handleCrosshair);
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      ma7SeriesRef.current = null;
      ma25SeriesRef.current = null;
      chart.remove();
    };
    // Mount chart once; options update dynamically below to avoid canvas flicker
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    candleSeriesRef.current?.applyOptions({
      priceFormat: {
        type: 'price',
        precision: pricePrecision,
        minMove,
      },
    });
    chartRef.current?.timeScale().applyOptions({
      secondsVisible: timeframe === '1M',
    });
  }, [pricePrecision, minMove, timeframe]);

  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const ma7Series = ma7SeriesRef.current;
    const ma25Series = ma25SeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries || !ma7Series || !ma25Series) return;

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
    ma7Series.setData(showMA ? ma7Data : []);
    ma25Series.setData(showMA ? ma25Data : []);

    const viewKey = `${symbol}:${timeframe}`;
    if (candles.length > 0 && fittedViewKeyRef.current !== viewKey) {
      fittedViewKeyRef.current = viewKey;
      // Avoid calling fitContent() on sparse charts so 1-24 candles keep natural bar widths
      if (candles.length >= 25) {
        chart.timeScale().fitContent();
      } else {
        chart.timeScale().applyOptions({ barSpacing: 12, rightOffset: 4 });
        chart.timeScale().scrollToRealTime();
      }
    }
  }, [candles, ma7Data, ma25Data, symbol, timeframe, showMA]);

  const activeCandle =
    (hoveredTime !== null ? candlesByTime.get(hoveredTime) : null) ??
    (candles.length > 0 ? candles[candles.length - 1] : null);
  const activeMa7 = activeCandle ? ma7ByTime.get(Number(activeCandle.time)) : undefined;
  const activeMa25 = activeCandle ? ma25ByTime.get(Number(activeCandle.time)) : undefined;

  const activeChange = activeCandle
    ? ((activeCandle.close - activeCandle.open) / (activeCandle.open || 1)) * 100
    : 0;
  const activeIsGreen = activeCandle ? activeCandle.close >= activeCandle.open : true;

  return (
    <div
      className={`w-full relative bg-[#0e1116] rounded-lg p-2.5 overflow-hidden flex flex-col select-none ${
        isFullscreen ? 'flex-1 min-h-0' : ''
      }`}
    >
      {/* Header OHLCV Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-[10px] text-[#848e9c] z-10 font-numeric mb-1.5 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-semibold text-[#eaecef]">
            {symbol.replace('_', '/')} • {timeframe} • TradingView Lightweight Charts
          </span>
          {showMA && activeMa7 !== undefined && (
            <span className="text-[#f5b642]">
              MA(7): {formatPrice(activeMa7.toFixed(pricePrecision), tickSize)}
            </span>
          )}
          {showMA && activeMa25 !== undefined && (
            <span className="text-[#a855f7]">
              MA(25): {formatPrice(activeMa25.toFixed(pricePrecision), tickSize)}
            </span>
          )}
        </div>
        {activeCandle && (
          <div className="flex flex-wrap items-center gap-2.5">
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
      <div className={isFullscreen ? 'relative w-full flex-1 min-h-[320px]' : 'relative w-full h-[280px]'}>
        <div ref={chartWrapRef} className="w-full h-full" />
        {candles.length === 0 && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#0e1116]/90 text-xs text-[#848e9c] border border-dashed border-[#232933] rounded pointer-events-none">
            <div>{t('chart.noTrades')}</div>
            {currentPrice && parseFloat(currentPrice) > 0 && (
              <div className="mt-1 font-numeric text-[#eaecef]">
                {t('chart.referencePrice')} {formatPrice(currentPrice, tickSize)}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
