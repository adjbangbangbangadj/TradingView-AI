import { fetchSinaCommodityQuote } from '../adapters/commodityAdapter';
import { fetchSinaCffexQuote } from '../adapters/indexFuturesAdapter';
import { mapIndexFuturesInstrument } from '../catalog';
import { getIndexFuturesSession } from './sessions';
import type { UpstreamRelayContext, UpstreamRelayHandle } from './types';

// Target start-to-start cadence without overlapping slow requests.
const POLL_INTERVAL_MS = 250;
const CLOSED_RECHECK_MS = 60_000;

/**
 * Stock Index Futures live relay (US NQ/ES/YM, HK HSI, CN CFFEX IF/IC/IH/IM):
 * - Evaluates exact region-specific trading session (`us_23x5`, `cn_cffex`, `hk_futures`).
 * - Outside trading hours, emits `market_closed` and pauses polling.
 * - During trading hours, streams live quotes without overlapping requests
 *   (Sina `hf_*` for US/HK, `CFF_RE_*` for CFFEX main continuous).
 */
export function startIndexFuturesRelay(ctx: UpstreamRelayContext): UpstreamRelayHandle {
  const { params, signal, emit } = ctx;
  const spec = mapIndexFuturesInstrument(params.symbol);

  if (!spec) {
    emit({
      type: 'status',
      state: 'fallback_poll',
      provider: 'eastmoney_futures',
      message: `暂不支持实时流的股指期货代码：${params.symbol}`,
    });
    return { close: () => {} };
  }

  const providerTag = spec.sinaCode ? 'sina_futures' : 'eastmoney_futures';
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

  const closedLabel =
    spec.region === 'cn_cffex'
      ? '中金所股指期货休市静默（09:30–11:30 / 13:00–15:00）'
      : spec.region === 'hk_futures'
        ? '恒指期货休市静默（日盘/夜盘 T+1）'
        : '美股指期货休市静默（5×23 交易，美东 17:00–18:00 结算）';

  const tick = async () => {
    if (closed || signal.aborted) return;

    const started = Date.now();
    const session = getIndexFuturesSession(spec.region);
    if (session === 'closed') {
      announcedLive = false;
      if (!announcedClosed) {
        announcedClosed = true;
        emit({
          type: 'status',
          state: 'market_closed',
          provider: providerTag,
          message: closedLabel,
        });
      }
      scheduleNext(CLOSED_RECHECK_MS);
      return;
    }

    announcedClosed = false;

    try {
      let price: number | null = null;
      let volume = 0;
      let volumeMode: 'tick_delta' | 'day_cumulative' = 'tick_delta';

      if (spec.sinaInnerSymbol && spec.sinaCode) {
        const quote = await fetchSinaCffexQuote(spec.sinaCode, signal);
        if (quote) {
          price = quote.price;
          volume = quote.volume;
          volumeMode = 'day_cumulative';
        }
      } else if (spec.sinaCode) {
        const quote = await fetchSinaCommodityQuote(spec.sinaCode, signal);
        if (quote) price = quote.price;
      }

      if (closed || signal.aborted) return;

      if (price !== null && Number.isFinite(price) && price > 0) {
        if (!announcedLive) {
          announcedLive = true;
          emit({
            type: 'status',
            state: 'connected',
            provider: providerTag,
            message: `${spec.displayName} 实时行情（约 0.25s 刷新）`,
          });
        }
        emit({
          type: 'tick',
          market: 'index_futures',
          symbol: spec.symbol,
          price,
          timestamp: Date.now(),
          volume,
          volumeMode,
        });
      }
    } catch {
      if (closed || signal.aborted) return;
      announcedLive = false;
      emit({
        type: 'status',
        state: 'reconnecting',
        provider: providerTag,
        message: '股指期货行情波动，正在重试...',
      });
    }

    scheduleNext(announcedLive ? Math.max(25, POLL_INTERVAL_MS - (Date.now() - started)) : 1000);
  };

  void tick();

  return { close: cleanup };
}
