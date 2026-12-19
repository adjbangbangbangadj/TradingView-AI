import type { MarketType } from '../../types';
import { getIndexFuturesSession, getLocalClock, getMarketSession } from './sessions';

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const NY = 'America/New_York';

// Local calendar date represented as UTC midnight. Sample the offset on the
// TARGET day, since a Saturday countdown can cross a Sunday DST change.
// All scheduled local times here are in the afternoon/evening.
function evening(date: number, minutes: number, zone = NY) {
  const noon = getLocalClock(date + 12 * 60 * MINUTE, zone);
  return date + (minutes + 720 - noon.hour * 60 - noon.minute) * MINUTE;
}

// STARTRADER regular weekly schedule, server midnight = 17:00 New York.
// Only match the supported instruments, never infer a session for BTC or 24/7 gold.
export function mt5Break(symbol: string, now: number) {
  const code = symbol.toUpperCase().replace(/\.C$/, '');
  const fx = ['EURUSD', 'GBPUSD', 'USDJPY'].includes(code);
  const metal = code === 'XAUUSD' || code === 'XAGUSD';
  const brent = code === 'UKOUSD';
  if (!fx && !metal && !brent && code !== 'USOUSD' && code !== 'CL-OIL') return null;

  const c = getLocalClock(now, NY);
  const weekend = c.weekday === 5 || c.weekday === 6 || c.weekday === 0;
  const today = Date.UTC(c.year, c.month - 1, c.day);
  const closeDate = weekend ? today - ((c.weekday + 2) % 7) * DAY : today;
  const closeMinute = 17 * 60 - (fx || metal ? (weekend ? 3 : 2) : 0);
  const closedAt = evening(closeDate, closeMinute);
  if (now < closedAt) return null;
  const openDate = weekend ? closeDate + 2 * DAY : closeDate;
  // Brent follows UK daylight saving. Its weekday maintenance lasts longer.
  const openAt = brent
    ? evening(openDate, (weekend ? 23 : 25) * 60, 'Europe/London')
    : evening(openDate, fx ? 17 * 60 + 1 : 18 * 60 + Number(metal));
  return now < openAt ? { closedAt, openAt, weekend } : null;
}

export function nextOpen(market: MarketType, symbol: string, now: number) {
  if (market === 'crypto') return null;
  if (market === 'mt5') return mt5Break(symbol, now)?.openAt ?? null;

  const code = symbol.toUpperCase();
  const region = /^(IF|IH|IC|IM)/.test(code) ? 'cn_cffex'
    : /^(HSI|MHI|HHI)/.test(code) ? 'hk_futures' : 'us_23x5';
  function closed(at: number) {
    if (market === 'index_futures') return getIndexFuturesSession(region, at) === 'closed';
    return getMarketSession(market, at) === 'closed';
  }

  // Reuse the feed's calendar for lunch, overnight sessions and extended hours.
  // Every trading window is longer than one hour. Locate it then refine to a minute.
  if (!closed(now)) return null;
  let lo = Math.floor(now / MINUTE);
  for (let i = 0; i < 7 * 24; i++) {
    let hi = lo + 60;
    if (!closed(hi * MINUTE)) {
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (closed(mid * MINUTE)) lo = mid;
        else hi = mid;
      }
      return hi * MINUTE;
    }
    lo = hi;
  }
  return null;
}

export function formatRemaining(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(total / 86400);
  const time = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
  return (days ? days + '天 ' : '') + time;
}
