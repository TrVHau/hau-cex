import type { Time, UTCTimestamp } from 'lightweight-charts';
import type { Kline, Trade } from '../types';

export type ChartTimeframe = '1M' | '5M' | '15M' | '1H' | '4H' | '1D' | '1W';

export interface FormattedCandle {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export const INTERVAL_MS_MAP: Record<ChartTimeframe, number> = {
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

export function formatChartTick(time: Time, tickMarkType: number): string | null {
  if (typeof time !== 'number') return null;
  const d = new Date(time * 1000);
  // TickMarkType enum values from lightweight-charts: Year=0, Month=1, DayOfMonth=2, Time=3, TimeWithSeconds=4
  if (tickMarkType === 0) return String(d.getFullYear());
  if (tickMarkType === 1) return `${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
  if (tickMarkType === 2) {
    return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
  }
  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return tickMarkType === 4 ? `${hhmm}:${pad2(d.getSeconds())}` : hhmm;
}

export function formatCrosshairTime(time: Time): string {
  if (typeof time !== 'number') return String(time);
  const d = new Date(time * 1000);
  const datePart = `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
  const timePart = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return d.getSeconds() > 0
    ? `${datePart} ${timePart}:${pad2(d.getSeconds())}`
    : `${datePart} ${timePart}`;
}

export function calcMA(
  candles: FormattedCandle[],
  period: number,
): Array<{ time: UTCTimestamp; value: number }> {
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
export function mergeCandles(
  rawKlines: Kline[],
  recentTrades: Trade[],
  intervalMs: number,
): FormattedCandle[] {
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
