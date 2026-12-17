import type { MarketType } from '../../types';

export type TradingSessionState = 'open' | 'extended' | 'closed';

export interface LocalClockParts {
  weekday: number; // 0=Sun..6=Sat
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getLocalClock(timestampMs: number, timeZone: string): LocalClockParts {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const map: Record<string, string> = {};
  for (const part of dtf.formatToParts(new Date(timestampMs))) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  return {
    weekday: WEEKDAY_MAP[map.weekday ?? 'Sun'] ?? 0,
    year: Number(map.year ?? 1970),
    month: Number(map.month ?? 1),
    day: Number(map.day ?? 1),
    hour: Number(map.hour ?? 0),
    minute: Number(map.minute ?? 0),
  };
}

/**
 * Deterministic trading-session scheduler:
 * - Crypto: 24/7 'open'
 * - CN A-Shares (Asia/Shanghai): Mon-Fri 09:15–11:30 & 13:00–15:00 'open', else 'closed'
 * - US Stocks (America/New_York, DST-aware):
 *     Mon-Fri 09:30–16:00 'open'
 *     Mon-Fri 04:00–09:30 & 16:00–20:00 'extended'
 *     else 'closed'
 */
export function getMarketSession(market: MarketType, nowMs = Date.now()): TradingSessionState {
  if (market === 'crypto') return 'open';

  if (market === 'cn_a_share') {
    const c = getLocalClock(nowMs, 'Asia/Shanghai');
    if (c.weekday === 0 || c.weekday === 6) return 'closed';
    const mins = c.hour * 60 + c.minute;
    const inMorning = mins >= 9 * 60 + 15 && mins <= 11 * 60 + 30;
    const inAfternoon = mins >= 13 * 60 && mins <= 15 * 60;
    return inMorning || inAfternoon ? 'open' : 'closed';
  }

  // us_stock
  const c = getLocalClock(nowMs, 'America/New_York');
  if (c.weekday === 0 || c.weekday === 6) return 'closed';
  const mins = c.hour * 60 + c.minute;
  if (mins >= 9 * 60 + 30 && mins < 16 * 60) return 'open';
  if ((mins >= 4 * 60 && mins < 9 * 60 + 30) || (mins >= 16 * 60 && mins < 20 * 60)) {
    return 'extended';
  }
  return 'closed';
}
