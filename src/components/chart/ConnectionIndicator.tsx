'use client';

import type { ConnStatus } from '@/lib/types';

const STATUS_META: Record<ConnStatus, { label: string; dot: string; text: string }> = {
  live: { label: 'WS 实时', dot: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]', text: 'text-emerald-300' },
  polling: { label: '轮询刷新', dot: 'bg-sky-400', text: 'text-sky-300' },
  delayed: { label: '延迟/休市行情', dot: 'bg-slate-400', text: 'text-slate-300' },
  connecting: { label: '连接中', dot: 'bg-amber-400 animate-pulse', text: 'text-amber-300' },
  reconnecting: { label: '重连中', dot: 'bg-amber-400 animate-pulse', text: 'text-amber-300' },
  offline: { label: '已断开', dot: 'bg-rose-500', text: 'text-rose-300' },
};

export function ConnectionIndicator({ status }: { status: ConnStatus }) {
  const meta = STATUS_META[status];
  return (
    <div
      className="flex shrink-0 items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900/90 px-2 py-1 text-xs whitespace-nowrap"
      title={`行情连接状态：${meta.label}`}
      data-testid="conn-indicator"
      data-status={status}
    >
      <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
      <span className={`font-medium ${meta.text}`}>{meta.label}</span>
    </div>
  );
}
