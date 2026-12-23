'use client';

import { useEffect, useState } from 'react';
import { formatRemaining, nextOpen } from '@/lib/market/stream/nextOpen';
import { useMarketStore } from '@/lib/store/marketStore';
import type { ConnStatus, MarketType } from '@/lib/types';

const beijingTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', weekday: 'short', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', hour12: false,
});

function ClosedSession({ message }: { message?: string | null }) {
  const market = useMarketStore(s => s.market);
  const symbol = useMarketStore(s => s.symbol);
  return <OpenCountdown key={market + ':' + symbol} market={market} symbol={symbol} message={message} />;
}

function OpenCountdown({ market, symbol, message }: {
  market: MarketType;
  symbol: string;
  message?: string | null;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [target] = useState(() => nextOpen(market, symbol, now));
  const pending = target !== null && now < target;
  useEffect(() => {
    if (!pending) return;
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [pending]);

  if (target === null) return <>休市静默</>;
  if (!pending) return <>等待开盘报价</>;
  const event = market === 'us_stock' ? '盘前' :
    market === 'cn_a_share' && new Date(target).getUTCMinutes() === 15 ? '集合竞价' : '开盘';
  const at = beijingTime.format(target);
  const title = symbol + ' · 预计' + event + ' ' + at + '（北京时间，按常规交易时段）';
  return (
    <span className="inline-flex items-center gap-1.5" title={message ? title + '\n' + message : title}>
      <span className="hidden lg:inline">休市 ·</span>
      <span>距{event}</span>
      <time className="tabular-nums text-slate-100" dateTime={new Date(target).toISOString()}>
        {formatRemaining(target - now)}
      </time>
    </span>
  );
}

const STATUS_META: Record<ConnStatus, { label: string; dot: string; text: string }> = {
  live: { label: 'SSE 实时', dot: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]', text: 'text-emerald-300' },
  polling: { label: '快照轮询', dot: 'bg-sky-400', text: 'text-sky-300' },
  market_closed: { label: '休市静默', dot: 'bg-slate-400', text: 'text-slate-300' },
  delayed: { label: '延迟/休市行情', dot: 'bg-slate-400', text: 'text-slate-300' },
  connecting: { label: '连接中', dot: 'bg-amber-400 animate-pulse', text: 'text-amber-300' },
  reconnecting: { label: '重连中', dot: 'bg-amber-400 animate-pulse', text: 'text-amber-300' },
  offline: { label: '已断开', dot: 'bg-rose-500', text: 'text-rose-300' },
};

const PROVIDER_SHORT: Record<string, string> = {
  mt5: 'MT5',
  binance: 'Binance',
  okx: 'OKX',
  finnhub: 'Finnhub',
  alpaca: 'Alpaca',
  eastmoney_sse: '东财SSE',
  eastmoney: '东财',
  eastmoney_us_sse: '东财美股SSE',
  eastmoney_us: '东财美股',
  eastmoney_commodity: '东财贵金属',
  eastmoney_spot: '东财实时',
  swissquote_spot: 'Swissquote',
  sina_commodity: '新浪贵金属',
  eastmoney_futures: '东财股指',
  sina_futures: '新浪股指',
  yahoo: 'Yahoo',
  polygon: 'Polygon',
  custom_sse: '桥接SSE',
  custom_http: '桥接',
};

export function ConnectionIndicator({
  status,
  provider,
  message,
  rttMs,
  reused,
  frameIntervalMs,
}: {
  status: ConnStatus;
  provider?: string | null;
  message?: string | null;
  rttMs?: number | null;
  reused?: boolean;
  frameIntervalMs?: number | null;
}) {
  const meta = STATUS_META[status];
  const shortProv = provider ? (PROVIDER_SHORT[provider] ?? provider) : '';
  const displayLabel =
    status === 'live' && shortProv ? `${shortProv} 实时` : meta.label;
  const showLatency =
    (status === 'live' || status === 'polling') &&
    ((typeof rttMs === 'number' && Number.isFinite(rttMs) && rttMs >= 0) ||
      (typeof frameIntervalMs === 'number' && Number.isFinite(frameIntervalMs) && frameIntervalMs >= 0));
  const metricMs =
    typeof rttMs === 'number' && Number.isFinite(rttMs) && rttMs >= 0
      ? Math.round(rttMs)
      : typeof frameIntervalMs === 'number' && Number.isFinite(frameIntervalMs)
        ? Math.round(frameIntervalMs)
        : null;
  const latencyColor =
    metricMs === null
      ? 'text-slate-400'
      : metricMs <= 250
        ? 'text-emerald-400/90'
        : metricMs <= 800
          ? 'text-amber-300/90'
          : 'text-rose-300/90';

  const details: string[] = [];
  if (shortProv) details.push(`源: ${shortProv}`);
  if (status === 'live') details.push(reused ? 'WS 连接: 复用' : 'WS 连接: 新建');
  if (typeof rttMs === 'number' && Number.isFinite(rttMs)) details.push(`首帧/RTT: ${Math.round(rttMs)}ms`);
  if (typeof frameIntervalMs === 'number' && Number.isFinite(frameIntervalMs)) {
    details.push(`最近 Tick 间隔: ${Math.round(frameIntervalMs)}ms`);
  }
  if (message) details.push(message);

  const titleText = `行情链路：${displayLabel}${details.length ? ` · ${details.join(' · ')}` : ''}`;

  return (
    <div
      className="flex shrink-0 items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900/90 px-2 py-1 text-xs whitespace-nowrap"
      title={titleText}
      data-testid="conn-indicator"
      data-status={status}
      data-provider={provider ?? ''}
    >
      <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
      <span className={`font-medium ${meta.text}`}>
        {status === 'market_closed' ? <ClosedSession message={message} /> : displayLabel}
      </span>
      {showLatency && metricMs !== null && (
        <span
          data-testid="conn-latency-ms"
          className={`border-l border-slate-800 pl-1.5 font-mono text-[10px] tabular-nums ${latencyColor}`}
        >
          {metricMs}ms
        </span>
      )}
    </div>
  );
}
