import { fetchSinaCommodityQuote, type SinaCommodityQuote } from '../adapters/commodityAdapter';
import { mapCommodityInstrument, type CommodityInstrumentSpec } from '../catalog';
import {
  fetchEastmoneySpotQuote,
  fetchSwissquoteSpotQuote,
  type SpotMetalQuote,
  type SpotMetalSourceId,
} from '../spotMetalFeed';
import { getMarketSession } from './sessions';
import type { StatusStreamEvent, TickStreamEvent, UpstreamRelayContext, UpstreamRelayHandle } from './types';

const POLL_INTERVAL_MS = 400;
const CLOSED_RECHECK_MS = 60_000;
const PRIMARY_INTERVAL_MS = 150;
const PRIMARY_RETRY_MS = 2_000;
const FIRST_QUOTE_BUDGET_MS = 300;
const PRIMARY_STALL_MS = 1_250;
const SPOT_RETRY_DELAY_MS = 180;
const SPOT_QUOTE_MAX_AGE_MS = 5_000;

export interface CommodityRelayDeps {
  now?: () => number;
  fetchSwissquote?: (symbol: string, signal: AbortSignal) => Promise<SpotMetalQuote | null>;
  fetchEastmoney?: (secid: string, signal: AbortSignal) => Promise<SpotMetalQuote | null>;
  fetchSina?: (sinaCode: string, signal?: AbortSignal) => Promise<SinaCommodityQuote | null>;
}

type SpotRelaySourceId = SpotMetalSourceId | 'sina_commodity';

interface SpotRelayQuote {
  price: number;
  timestamp: number;
  priceChangePercent?: number;
}

/**
 * International Spot Metals & Commodity live relay:
 * - XAUUSD / XAGUSD use the low-latency spot-metals chain (Swissquote -> Eastmoney -> Sina).
 * - Other commodities poll Sina's international quote without overlapping requests.
 * - Outside 23x5 open hours, emits `market_closed` and stays quiet until market reopens.
 */
export function startCommodityRelay(
  ctx: UpstreamRelayContext,
  deps: CommodityRelayDeps = {},
): UpstreamRelayHandle {
  const { params, signal, emit } = ctx;
  const spec = mapCommodityInstrument(params.symbol);

  if (!spec) {
    emit({
      type: 'status',
      state: 'fallback_poll',
      provider: 'sina_commodity',
      message: `暂不支持实时流的贵金属代码：${params.symbol}`,
    });
    return { close: () => {} };
  }

  // Spot gold/silver: use the sub-second Swissquote BBO feed with Eastmoney and
  // Sina fallbacks. Sina's hf_XAU quote only changes every ~10-15s, so it stays
  // as the last-resort source instead of driving the live candle.
  if (spec.symbol === 'XAUUSD' || spec.symbol === 'XAGUSD') {
    return startSpotMetalRelay(ctx, spec, deps);
  }

  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let announcedLive = false;
  let announcedClosed = false;

  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearTimer();
  };

  signal.addEventListener('abort', cleanup, { once: true });

  const scheduleNext = (delayMs: number) => {
    if (closed || signal.aborted) return;
    clearTimer();
    timer = setTimeout(() => {
      void tick();
    }, delayMs);
  };

  const tick = async () => {
    if (closed || signal.aborted) return;

    const startedAt = Date.now();
    const session = getMarketSession('commodity');
    if (session === 'closed') {
      announcedLive = false;
      if (!announcedClosed) {
        announcedClosed = true;
        emit({
          type: 'status',
          state: 'market_closed',
          provider: 'sina_commodity',
          message: '国际贵金属休市静默（周一～周五 23×5 交易，美东 17:00–18:00 结算）',
        });
      }
      scheduleNext(CLOSED_RECHECK_MS);
      return;
    }

    announcedClosed = false;

    try {
      const quote = await (deps.fetchSina ?? fetchSinaCommodityQuote)(spec.sinaCode, signal);
      if (closed || signal.aborted) return;

      if (quote) {
        if (!announcedLive) {
          announcedLive = true;
          emit({
            type: 'status',
            state: 'connected',
            provider: 'sina_commodity',
            message: `${spec.displayName} 实时行情（约 0.4s 刷新）`,
          });
        }
        emit({
          type: 'tick',
          market: 'commodity',
          symbol: spec.symbol,
          price: quote.price,
          timestamp: Date.now(),
          volume: 0,
          volumeMode: 'tick_delta',
        });
      }
    } catch {
      if (closed || signal.aborted) return;
      announcedLive = false;
      emit({
        type: 'status',
        state: 'reconnecting',
        provider: 'sina_commodity',
        message: '贵金属行情波动，正在重试...',
      });
    }

    scheduleNext(announcedLive ? Math.max(25, POLL_INTERVAL_MS - (Date.now() - startedAt)) : 1000);
  };

  void tick();

  return { close: cleanup };
}

// Start requests on a cadence instead of adding a sleep after every network round trip.
// A second slot lets a fresh response overtake a slow one. Never queue more work.
function startSpotMetalRelay(
  ctx: Pick<UpstreamRelayContext, 'emit' | 'signal'>,
  spec: CommodityInstrumentSpec,
  deps: CommodityRelayDeps,
): UpstreamRelayHandle {
  const { signal, emit } = ctx;
  const now = deps.now ?? Date.now;
  const getSwissquote = deps.fetchSwissquote ?? fetchSwissquoteSpotQuote;
  const getEastmoney = deps.fetchEastmoney ?? fetchEastmoneySpotQuote;
  const getSina = deps.fetchSina ?? fetchSinaCommodityQuote;
  const labels = {
    swissquote_spot: 'Swissquote 实盘报价',
    eastmoney_spot: '东方财富快照',
    sina_commodity: '新浪财经备用',
  };
  const lifetime = new AbortController();
  let launchTimer: ReturnType<typeof setTimeout> | undefined;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  let active: SpotRelaySourceId | null = null;
  let lastTimestamp = 0;
  let lastPrice: number | undefined;
  let lastPrimaryAt = 0;
  let primaryFailures = 0;
  let nextLaunch = 0;
  let inFlight = 0;
  let fallback: AbortController | null = null;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let paused = false;

  const close = () => {
    lifetime.abort();
    stopFallback();
    clearTimeout(launchTimer);
    signal.removeEventListener('abort', close);
  };

  function publish(source: SpotRelaySourceId, quote: SpotRelayQuote) {
    if (active !== source) {
      active = source;
      emit({
        type: 'status',
        state: source === 'sina_commodity' ? 'fallback_poll' : 'connected',
        provider: source,
        message: `${spec.displayName} 实时行情（${labels[source]}）`,
      });
    }
    lastTimestamp = quote.timestamp;
    lastPrice = quote.price;
    emit({
      type: 'tick',
      market: 'commodity',
      symbol: spec.symbol,
      price: quote.price,
      timestamp: quote.timestamp,
      volume: 0,
      volumeMode: 'tick_delta',
      ...(typeof quote.priceChangePercent === 'number'
        ? { priceChangePercent: quote.priceChangePercent }
        : {}),
    });
  }

  function fresh(q: SpotRelayQuote | null): q is SpotRelayQuote {
    if (!q || !Number.isFinite(q.price) || q.price <= 0) return false;
    const age = now() - q.timestamp;
    return age >= -2000 && age <= SPOT_QUOTE_MAX_AGE_MS;
  }

  function stopFallback() {
    fallback?.abort();
    fallback = null;
    clearTimeout(fallbackTimer);
    clearTimeout(watchdog);
    watchdog = undefined;
  }

  // The primary continues independently, even while an Eastmoney/Sina request is stuck.
  function startFallback() {
    if (fallback || paused || lifetime.signal.aborted) return;
    if (getMarketSession('commodity', now()) === 'closed') return;
    if (active === 'swissquote_spot' && primaryFailures > 0) {
      emit({
        type: 'status',
        state: 'reconnecting',
        provider: 'eastmoney_spot',
        message: 'Swissquote 实盘报价 行情暂不可用，已切换至 东方财富快照',
      });
      active = null;
    }
    fallback = new AbortController();
    const abort = fallback.signal;
    let misses = 0;
    async function poll() {
      if (abort.aborted) return;
      const started = now();
      const useSina = misses >= 2;
      let quote: SpotRelayQuote | null = null;
      try {
        if (useSina) {
          const sina = await getSina(spec.sinaCode, abort);
          if (sina) {
            quote = {
              price: sina.price,
              timestamp: now(),
              priceChangePercent: sina.priceChangePercent ?? undefined,
            };
          }
        } else {
          quote = await getEastmoney(spec.secid, abort);
        }
      } catch {
        // Count failed and stale snapshots alike.
      }
      if (abort.aborted || getMarketSession('commodity', now()) === 'closed') return;
      if (fresh(quote)) {
        // Eastmoney timestamps have only second precision.
        const sameSecond = !useSina && active === 'eastmoney_spot' &&
          quote.timestamp === lastTimestamp && quote.price !== lastPrice;
        if (quote.timestamp > lastTimestamp || sameSecond) {
          publish(useSina ? 'sina_commodity' : 'eastmoney_spot', quote);
        }
        misses = 0;
      } else {
        misses = useSina ? 0 : misses + 1;
      }
      const interval = misses ? SPOT_RETRY_DELAY_MS : useSina ? POLL_INTERVAL_MS : 650;
      fallbackTimer = setTimeout(() => void poll(), Math.max(0, interval - (now() - started)));
    }
    void poll();
  }

  function armWatchdog(delay: number) {
    stopFallback();
    watchdog = setTimeout(startFallback, delay);
  }

  async function requestPrimary() {
    const started = now();
    inFlight++;
    const quote = await getSwissquote(spec.symbol, lifetime.signal).catch(() => null);
    inFlight--;
    if (lifetime.signal.aborted || paused) return;
    if (getMarketSession('commodity', now()) === 'closed') {
      scheduleLaunch();
      return;
    }
    if (fresh(quote)) {
      primaryFailures = 0;
      // An older HTTP response must never undo a newer price, even within the same bar.
      if (quote.timestamp > lastTimestamp) {
        lastPrimaryAt = now();
        nextLaunch = Math.min(nextLaunch, lastPrimaryAt + PRIMARY_INTERVAL_MS);
        armWatchdog(PRIMARY_STALL_MS);
        publish('swissquote_spot', quote);
      }
    } else if (started >= lastPrimaryAt) {
      primaryFailures++;
      if (primaryFailures >= 2 || !inFlight) {
        nextLaunch = now() + PRIMARY_RETRY_MS;
        startFallback();
      }
    }
    scheduleLaunch();
  }

  function scheduleLaunch() {
    clearTimeout(launchTimer);
    if (!lifetime.signal.aborted && inFlight < 2) {
      launchTimer = setTimeout(launch, Math.max(0, nextLaunch - now()));
    }
  }

  function launch() {
    if (getMarketSession('commodity', now()) === 'closed') {
      if (!paused) {
        paused = true;
        stopFallback();
        active = null;
        emit({
          type: 'status',
          state: 'market_closed',
          provider: 'swissquote_spot',
          message: '国际贵金属休市，暂停报价',
        });
      }
      launchTimer = setTimeout(launch, CLOSED_RECHECK_MS);
      return;
    }
    paused = false;
    if (!watchdog && !fallback) armWatchdog(FIRST_QUOTE_BUDGET_MS);
    if (now() >= nextLaunch && inFlight < 2) {
      nextLaunch = now() + PRIMARY_INTERVAL_MS;
      void requestPrimary();
    }
    scheduleLaunch();
  }

  if (!signal.aborted) {
    signal.addEventListener('abort', close, { once: true });
    launch();
  }
  return { close };
}

interface SpotChannel {
  listeners: Set<UpstreamRelayContext['emit']>;
  controller: AbortController;
  status?: StatusStreamEvent;
  tick?: TickStreamEvent;
  idleTimer?: ReturnType<typeof setTimeout>;
}

const channels = new Map<string, SpotChannel>();

// Public metal snapshots are independent of timeframe. Keep the feed warm across
// unsubscribe/subscribe while KLineChart reloads history. Never retain request keys.
export function subscribeCommodityRelay(
  ctx: UpstreamRelayContext,
  deps: CommodityRelayDeps = {},
): UpstreamRelayHandle {
  const spec = mapCommodityInstrument(ctx.params.symbol);
  if (spec?.symbol !== 'XAUUSD' && spec?.symbol !== 'XAGUSD') return startCommodityRelay(ctx, deps);
  const { signal, emit } = ctx;
  if (signal.aborted) return { close() {} };
  const key = spec.symbol;
  const existing = channels.get(key);
  const channel: SpotChannel = existing ?? { listeners: new Set(), controller: new AbortController() };
  clearTimeout(channel.idleTimer);
  channel.listeners.add(emit);

  const close = () => {
    signal.removeEventListener('abort', close);
    if (!channel.listeners.delete(emit) || channel.listeners.size) return;
    channel.idleTimer = setTimeout(() => {
      channels.delete(key);
      channel.controller.abort();
    }, 1_500);
  };
  signal.addEventListener('abort', close, { once: true });

  if (!existing) {
    channels.set(key, channel);
    startSpotMetalRelay({
      signal: channel.controller.signal,
      emit(event) {
        if (event.type === 'status') {
          channel.status = event;
          channel.tick = undefined;
        }
        if (event.type === 'tick') channel.tick = event;
        for (const listener of channel.listeners) listener(event);
      },
    }, spec, deps);
  } else {
    const age = (deps.now ?? Date.now)() - (channel.tick?.timestamp ?? 0);
    if (channel.status) emit(channel.status);
    if (channel.tick && age < PRIMARY_STALL_MS) emit(channel.tick);
  }
  return { close };
}
