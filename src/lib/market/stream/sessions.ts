import type { MarketType } from '../../types';
import type { IndexFuturesRegion } from '../catalog';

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

const clocks = new Map<string, Intl.DateTimeFormat>();

function clockFormatter(timeZone: string) {
  const cached = clocks.get(timeZone);
  if (cached) return cached;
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
  clocks.set(timeZone, dtf);
  return dtf;
}

export function getLocalClock(timestampMs: number, timeZone: string): LocalClockParts {
  const dtf = clockFormatter(timeZone);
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
 * - Commodity / Spot Metals (XAUUSD / XAGUSD / CME Globex, America/New_York 23x5):
 *     Sun 18:00–24:00 'open'
 *     Mon-Thu 00:00–17:00 & 18:00–24:00 'open' (17:00–18:00 daily settlement break 'closed')
 *     Fri 00:00–17:00 'open'
 *     Sat all day 'closed'
 */
export function getIndexFuturesSession(region: IndexFuturesRegion, nowMs = Date.now()): TradingSessionState {
  if (region === 'us_23x5') {
    return getMarketSession('commodity', nowMs);
  }
  if (region === 'cn_cffex') {
    // CFFEX index futures start at 09:30, after the A-share auction.
    const cn = getLocalClock(nowMs, 'Asia/Shanghai');
    if (cn.hour === 9 && cn.minute < 30) return 'closed';
    return getMarketSession('cn_a_share', nowMs);
  }
  // hk_futures (Asia/Hong_Kong):
  // Day session: Mon-Fri 09:15-12:00, 13:00-16:30
  // Night T+1 session: Mon-Fri 17:15-24:00, Tue-Sat 00:00-03:00
  const c = getLocalClock(nowMs, 'Asia/Hong_Kong');
  const mins = c.hour * 60 + c.minute;
  if (c.weekday === 0) return 'closed';
  if (c.weekday === 6) return mins < 3 * 60 ? 'open' : 'closed';
  if (c.weekday >= 2 && mins < 3 * 60) return 'open';
  if (
    (mins >= 9 * 60 + 15 && mins <= 12 * 60) ||
    (mins >= 13 * 60 && mins <= 16 * 60 + 30) ||
    mins >= 17 * 60 + 15
  ) {
    return 'open';
  }
  return 'closed';
}

export function getMarketSession(market: MarketType, nowMs = Date.now()): TradingSessionState {
  if (market === 'crypto') return 'open';

  if (market === 'commodity' || market === 'index_futures') {
    const c = getLocalClock(nowMs, 'America/New_York');
    if (c.weekday === 6) return 'closed';
    const mins = c.hour * 60 + c.minute;
    if (c.weekday === 0) return mins >= 18 * 60 ? 'open' : 'closed';
    if (c.weekday === 5) return mins < 17 * 60 ? 'open' : 'closed';
    // Mon-Thu: daily 17:00-18:00 NY maintenance break
    return mins >= 17 * 60 && mins < 18 * 60 ? 'closed' : 'open';
  }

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
