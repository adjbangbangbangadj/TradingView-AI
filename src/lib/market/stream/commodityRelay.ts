import { fetchSinaCommodityQuote } from '../adapters/commodityAdapter';
import { mapCommodityInstrument } from '../catalog';
import { getMarketSession } from './sessions';
import type { UpstreamRelayContext, UpstreamRelayHandle } from './types';

const POLL_INTERVAL_MS = 2_000;
const CLOSED_RECHECK_MS = 60_000;

/**
 * International Spot Metals & Commodity live relay:
 * - During 23x5 open hours (Sun 18:00 - Fri 17:00 NY, excl. daily 17:00-18:00 settlement),
 *   polls Sina real-time international quote (`hq.sinajs.cn/list=hf_XAU`) every 2s.
 * - Outside trading hours, emits `market_closed` and stays quiet until market reopens.
 */
export function startCommodityRelay(ctx: UpstreamRelayContext): UpstreamRelayHandle {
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
      const quote = await fetchSinaCommodityQuote(spec.sinaCode, signal);
      if (closed || signal.aborted) return;

      if (quote) {
        if (!announcedLive) {
          announcedLive = true;
          emit({
            type: 'status',
            state: 'connected',
            provider: 'sina_commodity',
            message: `${spec.displayName} 实时行情（2s 刷新）`,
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

    scheduleNext(POLL_INTERVAL_MS);
  };

  void tick();

  return { close: cleanup };
}
