'use client';

import type { ConnStatus } from '@/lib/types';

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
  binance: 'Binance',
  okx: 'OKX',
  finnhub: 'Finnhub',
  alpaca: 'Alpaca',
  eastmoney_sse: '东财SSE',
  eastmoney: '东财',
  eastmoney_us_sse: '东财美股SSE',
  eastmoney_us: '东财美股',
  eastmoney_commodity: '东财贵金属',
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
}: {
  status: ConnStatus;
  provider?: string | null;
  message?: string | null;
}) {
  const meta = STATUS_META[status];
  const shortProv = provider ? (PROVIDER_SHORT[provider] ?? provider) : '';
  const displayLabel =
    status === 'live' && shortProv ? `${shortProv} 实时` : meta.label;
  const titleText = message
    ? `行情流：${displayLabel} — ${message}`
    : `行情连接状态：${displayLabel}${shortProv ? ` (${shortProv})` : ''}`;

  return (
    <div
      className="flex shrink-0 items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900/90 px-2 py-1 text-xs whitespace-nowrap"
      title={titleText}
      data-testid="conn-indicator"
      data-status={status}
      data-provider={provider ?? ''}
    >
      <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
      <span className={`font-medium ${meta.text}`}>{displayLabel}</span>
    </div>
  );
}
