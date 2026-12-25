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

export interface Mt5BreakWindow {
  closedAt: number;
  openAt: number;
  weekend: boolean;
  holiday?: string;
}

/** Anonymous Gregorian Easter Sunday -> Good Friday (month 1-indexed, day 1-indexed). */
function goodFridayMonthDay(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const easterMonth = Math.floor((h + l - 7 * m + 114) / 31);
  const easterDay = ((h + l - 7 * m + 114) % 31) + 1;
  const goodFridayUtc = Date.UTC(year, easterMonth - 1, easterDay) - 2 * DAY;
  const dt = new Date(goodFridayUtc);
  return { month: dt.getUTCMonth() + 1, day: dt.getUTCDate() };
}

function reopenEveningForInstrument(
  openDate: number,
  opts: { fx: boolean; metal: boolean; brent: boolean; isWeekendReopen: boolean },
): number {
  if (opts.brent) {
    return evening(openDate, (opts.isWeekendReopen ? 23 : 25) * 60, 'Europe/London');
  }
  return evening(openDate, opts.fx ? 17 * 60 + 1 : 18 * 60 + Number(opts.metal));
}

// STARTRADER regular weekly + major western holiday schedule (server midnight = 17:00 New York).
// Only match the supported instruments, never infer a session for BTC or 24/7 gold.
export function mt5Break(symbol: string, now: number): Mt5BreakWindow | null {
  const code = symbol.toUpperCase().replace(/\.C$/, '');
  const fx = ['EURUSD', 'GBPUSD', 'USDJPY'].includes(code);
  const metal = code === 'XAUUSD' || code === 'XAGUSD';
  const brent = code === 'UKOUSD';
  const oil = brent || code === 'USOUSD' || code === 'CL-OIL';
  if (!fx && !metal && !oil) return null;

  const c = getLocalClock(now, NY);
  const today = Date.UTC(c.year, c.month - 1, c.day);

  // 1. Christmas Eve early close (Dec 24) & Christmas Day holiday (Dec 25)
  if (c.month === 12 && (c.day === 24 || c.day === 25 || c.day === 26 || c.day === 27)) {
    const dec24 = Date.UTC(c.year, 11, 24);
    const dec25 = Date.UTC(c.year, 11, 25);
    const dec25Dow = new Date(dec25).getUTCDay(); // 0=Sun..6=Sat
    if (dec25Dow >= 1 && dec25Dow <= 5) {
      // CME Metals/US Oil early close 13:45 NY; ICE Brent 19:00 London; FX 16:58 NY
      const xmasClose =
        dec25Dow === 1
          ? evening(dec24 - 2 * DAY, 17 * 60 - (fx || metal ? 3 : 0))
          : brent
            ? evening(dec24, 19 * 60, 'Europe/London')
            : evening(dec24, fx ? 16 * 60 + 58 : 13 * 60 + 45);
      // If Dec 25 is Friday, merge straight into Sunday evening reopen
      const xmasOpenDate = dec25Dow === 5 ? dec25 + 2 * DAY : dec25;
      const xmasOpen = reopenEveningForInstrument(xmasOpenDate, {
        fx,
        metal,
        brent,
        isWeekendReopen: dec25Dow === 5,
      });
      if (now >= xmasClose && now < xmasOpen) {
        return { closedAt: xmasClose, openAt: xmasOpen, weekend: dec25Dow === 5, holiday: '圣诞节休市' };
      }
    }
  }

  // 2. New Year's Eve close (Dec 31) & New Year's Day holiday (Jan 1)
  if ((c.month === 12 && c.day === 31) || (c.month === 1 && c.day <= 3)) {
    const nyYear = c.month === 12 ? c.year + 1 : c.year;
    const dec31 = Date.UTC(nyYear - 1, 11, 31);
    const jan1 = Date.UTC(nyYear, 0, 1);
    const jan1Dow = new Date(jan1).getUTCDay();
    if (jan1Dow >= 1 && jan1Dow <= 5) {
      const nyClose =
        jan1Dow === 1
          ? evening(dec31 - 2 * DAY, 17 * 60 - (fx || metal ? 3 : 0))
          : evening(dec31, 17 * 60 - (fx || metal ? 2 : 0));
      const nyOpenDate = jan1Dow === 5 ? jan1 + 2 * DAY : jan1;
      const nyOpen = reopenEveningForInstrument(nyOpenDate, {
        fx,
        metal,
        brent,
        isWeekendReopen: jan1Dow === 5,
      });
      if (now >= nyClose && now < nyOpen) {
        return { closedAt: nyClose, openAt: nyOpen, weekend: jan1Dow === 5, holiday: '元旦休市' };
      }
    }
  }

  // 3. Good Friday full-day holiday for CME Metals & Energy (closed Thu 17:00 NY -> Sun evening)
  if (metal || oil) {
    const gf = goodFridayMonthDay(c.year);
    const gfDate = Date.UTC(c.year, gf.month - 1, gf.day);
    if (Math.abs(today - gfDate) <= 3 * DAY) {
      const gfClose = evening(gfDate - DAY, 17 * 60 - (metal ? 2 : 0));
      const gfOpen = reopenEveningForInstrument(gfDate + 2 * DAY, {
        fx,
        metal,
        brent,
        isWeekendReopen: true,
      });
      if (now >= gfClose && now < gfOpen) {
        return { closedAt: gfClose, openAt: gfOpen, weekend: true, holiday: '耶稣受难日休市' };
      }
    }
  }

  // 4. Standard weekly Friday close & weekday 17:00–18:00 NY maintenance
  const weekend = c.weekday === 5 || c.weekday === 6 || c.weekday === 0;
  const closeDate = weekend ? today - ((c.weekday + 2) % 7) * DAY : today;
  const closeMinute = 17 * 60 - (fx || metal ? (weekend ? 3 : 2) : 0);
  const closedAt = evening(closeDate, closeMinute);
  if (now < closedAt) return null;
  const openDate = weekend ? closeDate + 2 * DAY : closeDate;
  const openAt = reopenEveningForInstrument(openDate, {
    fx,
    metal,
    brent,
    isWeekendReopen: weekend,
  });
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
