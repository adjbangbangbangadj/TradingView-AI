import { readMt5 } from '../adapters/mt5Adapter';
import { mt5Break } from './nextOpen';
import type { Candle } from '../../types';
import type { UpstreamRelayContext, UpstreamRelayHandle, StreamStatusState } from './types';

const POLL_MS = 50;
const STALE_MS = 30_000;
const BROKER_HALT_STALE_MS = 5 * 60_000;
const CLOSED_POLL_MS = 10_000;

function is24x7Mt5Crypto(symbol: string): boolean {
  return /^(BTC|ETH|SOL|XRP|LTC|DOGE|ADA|BNB|AVAX|DOT)/i.test(symbol.trim());
}

export function startMt5Relay(
  { params, signal, emit }: UpstreamRelayContext, read = readMt5,
): UpstreamRelayHandle {
  const { symbol, timeframe } = params;
  let previous: Candle | undefined;
  let state: StreamStatusState | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  const controller = new AbortController();
  const close = () => {
    clearTimeout(timer);
    controller.abort();
    signal.removeEventListener('abort', close);
  };
  const status = (next: StreamStatusState, message: string) => {
    if (next === state) return;
    state = next;
    emit({ type: 'status', provider: 'mt5', state, message });
  };

  async function poll() {
    const started = Date.now();
    let delay = POLL_MS;
    try {
      const from = previous?.timestamp ?? params.lastBarTime;
      const count = failures || (!previous && from) ? 500 : 2;
      const { bars, tickTime, mode, tradeDisabled, terminalLive } = await read(
        symbol,
        timeframe,
        count,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const now = Date.now();
      const latest = bars.at(-1)!;
      if (tickTime > now + 5000 || latest.timestamp > now + 5000 ||
          (from && latest.timestamp < from)) throw new Error('MT5 时间偏移异常');
      failures = 0;
      if (now - tickTime > STALE_MS) {
        const pause = mt5Break(symbol, now);
        const earlyCloseToleranceMs = pause?.holiday ? 6 * 60 * 60_000 : 60 * 60_000;
        const lastQuote = new Date(tickTime).toLocaleString('zh-CN', {
          timeZone: 'Asia/Shanghai',
          hour12: false,
        });
        // 1. Known scheduled weekend / daily maintenance / holiday break
        if (pause && tickTime >= pause.closedAt - earlyCloseToleranceMs) {
          const reason = pause.holiday ?? (pause.weekend ? '周末休市' : '日间维护');
          status('market_closed', symbol + ' · MT5 已连接，' + reason + ' · 最后报价 ' + lastQuote + '（北京时间）');
          delay = Math.min(CLOSED_POLL_MS, Math.max(500, pause.openAt - now));
        } else if (
          // 2. Broker explicitly disabled trading for this symbol OR terminal is verified live
          //    on 24/7 quotes while this non-crypto symbol has been quiet for >5 minutes
          !is24x7Mt5Crypto(symbol) &&
          (tradeDisabled === true || (terminalLive === true && now - tickTime > BROKER_HALT_STALE_MS))
        ) {
          const reason = tradeDisabled ? '品种休市/暂停交易' : '节假日或非交易时段休市';
          status('market_closed', symbol + ' · MT5 已连接，' + reason + ' · 最后报价 ' + lastQuote + '（北京时间）');
          delay = CLOSED_POLL_MS;
        } else {
          status('reconnecting', 'MT5 超过 30 秒未收到新报价，请检查交易时段和终端连接');
          delay = 500;
        }
      } else {
        status('connected', symbol + ' · ' + mode + ' · MT5 原生 K 线及 Tick 量');
      }
      // Send the final native candle before the first tick of the next period.
      for (const bar of bars) {
        if (from && bar.timestamp < from) continue;
        if (previous && bar.timestamp === previous.timestamp &&
            bar.close === previous.close && bar.open === previous.open &&
            bar.high === previous.high && bar.low === previous.low &&
            bar.volume === previous.volume) continue;
        previous = bar;
        emit({ type: 'tick', market: 'mt5', symbol, price: bar.close,
          timestamp: tickTime, volume: bar.volume, volumeMode: 'bar_replace',
          barTimestamp: bar.timestamp, barOpen: bar.open, barHigh: bar.high, barLow: bar.low });
      }
    } catch {
      if (controller.signal.aborted) return;
      status('reconnecting', 'MT5 连接中断或时间异常，正在重试');
      delay = Math.min(5000, 250 * 2 ** Math.min(5, ++failures));
    }
    if (!controller.signal.aborted) timer = setTimeout(poll, Math.max(5, delay - (Date.now() - started)));
  }

  if (!signal.aborted) {
    signal.addEventListener('abort', close, { once: true });
    void poll();
  }
  return { close };
}
