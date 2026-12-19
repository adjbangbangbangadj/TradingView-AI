import { commodityAdapter } from '../adapters/commodityAdapter';
import { isSpotMetal, mapCommodityInstrument } from '../catalog';
import { alignCandleTimestamp } from '../liveAggregator';
import { subscribeCommodityRelay } from './commodityRelay';
import { getMarketSession } from './sessions';
import type { Candle, Timeframe } from '../../types';
import type { MarketStreamEvent, StreamStatusState, UpstreamRelayContext, UpstreamRelayHandle } from './types';

// The minute series refreshes about once a second. Never overlap full history requests.
const INTERVAL_MS = 600;
const PROVIDER = 'eastmoney_commodity';

type Emit = UpstreamRelayContext['emit'];
type LoadBars = typeof commodityAdapter.fetchKlines;

function sameBar(a: Candle, b: Candle): boolean {
  return a.timestamp === b.timestamp && a.open === b.open && a.close === b.close &&
    a.high === b.high && a.low === b.low && a.volume === b.volume;
}

// KLineChart can only replace its last candle. Deliver the final OHLC of that
// candle before appending the next one, including any bars missed in a short outage.
export function startSpotBars(
  symbol: string, timeframe: Timeframe, emit: Emit,
  load: LoadBars = (params) => commodityAdapter.fetchKlines(params),
): UpstreamRelayHandle {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let previous: Candle | undefined;
  let state: StreamStatusState | undefined;
  let failures = 0;
  const status = (next: StreamStatusState, message: string) => {
    if (state === next) return;
    state = next;
    emit({ type: 'status', provider: PROVIDER, state, message });
  };

  async function poll() {
    if (signal.aborted) return;
    const start = Date.now();
    const closed = getMarketSession('commodity', start) === 'closed';
    if (closed && !previous) {
      status('market_closed', '贵金属休市');
      timer = setTimeout(poll, 60_000);
      return;
    }

    let interval = INTERVAL_MS;
    try {
      const bars = await load({
        symbol, timeframe, limit: state === 'reconnecting' ? 64 : 4,
        signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
      });
      if (signal.aborted) return;
      const latest = bars.at(-1);
      const bucket = alignCandleTimestamp('commodity', timeframe, Date.now());
      if (!latest || latest.timestamp > bucket || (previous && latest.timestamp < previous.timestamp)) {
        throw new Error('Out-of-order snapshot');
      }

      failures = 0;
      if (!closed && latest.timestamp < alignCandleTimestamp('commodity', timeframe, start - 5000)) {
        status('reconnecting', '等待东方财富更新当前周期，保留上次有效 K 线');
      } else if (!closed) {
        status('connected', '东方财富同源 K 线 · 现货金银未提供成交量');
      }

      // The initial history has already been loaded. Only the boundary pair
      // can have changed between that request and the first subscription.
      for (const b of previous ? bars : bars.slice(-2)) {
        if (previous && (b.timestamp < previous.timestamp || sameBar(previous, b))) continue;
        previous = b;
        emit({
          type: 'tick', market: 'commodity', symbol, timestamp: Date.now(),
          barTimestamp: b.timestamp, barOpen: b.open, barHigh: b.high, barLow: b.low,
          price: b.close, volume: b.volume, volumeMode: 'bar_replace',
        });
      }
      if (closed) {
        previous = undefined;
        interval = 60_000;
        status('market_closed', '贵金属休市');
      }
    } catch {
      if (signal.aborted) return;
      failures++;
      status('reconnecting', '东方财富 K 线暂不可用，保留原图并重试');
    }
    if (!signal.aborted) {
      const delay = failures ? Math.min(15_000, 1000 * 2 ** Math.min(failures, 4))
        : Math.max(0, interval - (Date.now() - start));
      timer = setTimeout(poll, delay);
    }
  }

  void poll();
  return { close() { clearTimeout(timer); controller.abort(); } };
}

interface ChartFeed {
  listeners: Set<Emit>;
  handle: UpstreamRelayHandle;
  status?: MarketStreamEvent;
  latest?: MarketStreamEvent;
}

const feeds = new Map<string, ChartFeed>();

// Share only the public chart feed. The independently shared Swissquote midpoint
// is delivered on a different event type and cannot affect OHLC or indicators.
export function subscribeCommodityChart(ctx: UpstreamRelayContext): UpstreamRelayHandle {
  const symbol = mapCommodityInstrument(ctx.params.symbol)?.symbol;
  if (!symbol || !isSpotMetal(symbol)) return subscribeCommodityRelay(ctx);
  const { signal, emit, params: { timeframe } } = ctx;
  if (signal.aborted) return { close() {} };

  let swissquote = false;
  const reference = subscribeCommodityRelay({
    ...ctx,
    emit(event) {
      if (event.type === 'status') swissquote = event.provider === 'swissquote_spot' && event.state === 'connected';
      if (swissquote && event.type === 'tick') {
        emit({ type: 'spot_reference', symbol, price: event.price, timestamp: event.timestamp });
      }
    },
  });

  const key = `${symbol}:${timeframe}`;
  let feed = feeds.get(key);
  if (!feed) {
    const channel: ChartFeed = { listeners: new Set(), handle: { close() {} } };
    channel.handle = startSpotBars(symbol, timeframe, (event) => {
      if (event.type === 'status') channel.status = event;
      if (event.type === 'tick') channel.latest = event;
      for (const listener of channel.listeners) listener(event);
    });
    feeds.set(key, channel);
    feed = channel;
  }

  const close = () => {
    signal.removeEventListener('abort', close);
    reference.close();
    if (!feed.listeners.delete(emit) || feed.listeners.size) return;
    feed.handle.close();
    feeds.delete(key);
  };
  feed.listeners.add(emit);
  signal.addEventListener('abort', close, { once: true });
  if (feed.status) emit(feed.status);
  if (feed.latest) emit(feed.latest);
  return { close };
}
