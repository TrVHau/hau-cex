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
} from 'lightweight-charts';
import Decimal from 'decimal.js';
import { useKlines, useRecentTrades } from '../../hooks/useApi';
import {
  INTERVAL_MS_MAP,
  calcMA,
  formatChartTick,
  formatCrosshairTime,
  mergeCandles,
  type ChartTimeframe,
  type FormattedCandle,
} from '../../lib/chartUtils';
import { formatPrice } from '../../lib/utils';
import { useI18n } from '../../lib/i18nContext';
import { ChartOhlcvLegend } from './ChartOhlcvLegend';

interface CandlestickChartProps {
  symbol: string;
  timeframe: ChartTimeframe;
  currentPrice: string;
  tickSize?: string;
  isFullscreen?: boolean;
  showMA?: boolean;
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
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) =>
          formatChartTick(time, tickMarkType),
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

    const currentKey = `${symbol}:${timeframe}`;
    if (candles.length > 0 && fittedViewKeyRef.current !== currentKey) {
      fittedViewKeyRef.current = currentKey;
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

  return (
    <div
      className={`w-full relative bg-[#0e1116] rounded-lg p-2.5 overflow-hidden flex flex-col select-none ${
        isFullscreen ? 'flex-1 min-h-0' : ''
      }`}
    >
      <ChartOhlcvLegend
        symbol={symbol}
        timeframe={timeframe}
        showMA={showMA}
        activeCandle={activeCandle}
        activeMa7={activeMa7}
        activeMa25={activeMa25}
        pricePrecision={pricePrecision}
        tickSize={tickSize}
      />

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
