'use client';

import { useStudyStore } from '@/lib/store/studyStore';
import { useMarketStore } from '@/lib/store/marketStore';

export function StudySettings({ id }: { id: string }) {
  const { filled, resetHour, clear } = useStudyStore();
  const market = useMarketStore(s => s.market);
  const tf = useMarketStore(s => s.timeframe);
  return (
    <div className="space-y-3 px-5 pb-4 text-xs leading-5 text-slate-200">
      {id === 'FVG' && (
        <div className="border-t border-slate-700 pt-2">
          <div className="flex justify-between"><strong className="text-teal-300">FVG</strong>
            <label><input type="checkbox" checked={filled} onChange={e => useStudyStore.setState({ filled: e.target.checked })} /> 显示已回补</label></div>
          <p className="text-slate-400">第三根收盘后确认，青色看涨，红色看跌。影线完全穿过后停止延伸。检查近 500 根，最多显示 32 个区间。</p>
        </div>
      )}
      {id === 'VWAP' && (
        <div className="border-t border-slate-700 pt-2">
          <div className="flex items-center justify-between"><strong className="text-amber-300">VWAP</strong>
            {tf === '1d' ? '日线按月重置' : <label>每日重置（北京时间）
              <select aria-label="VWAP 重置时间" className="ml-1 rounded bg-slate-800 p-1" value={resetHour}
                onChange={e => useStudyStore.setState({ resetHour: Number(e.target.value) })}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
              </select>
            </label>}
          </div>
          <p className="text-slate-400">用高、低、收的均值按{market === 'mt5' ? ' Tick 次数' : '成交量'}加权。从已加载数据开始累计，缺量时不绘制。</p>
        </div>
      )}
      {id === 'TP' && (
        <div className="border-t border-slate-700 pt-2">
          <div className="flex justify-between"><strong>盈亏比目标位</strong>
            <button onClick={() => clear?.()} className="text-rose-300">清除目标位</button></div>
          <p className="text-slate-400">先点入场价，再点止损价。两者价差为 1R，拖动锚点可调整，切换品种时清除。</p>
          <div className="mt-2 grid grid-cols-2 gap-1 tabular-nums">
            <span className="text-teal-300">TP1 · 1.618R</span><span className="text-teal-300">TP1max · 1.88R</span>
            <span className="text-violet-300">TP2 · 2.618R</span><span className="text-violet-300">TP2max · 2.88R</span>
            <span className="text-blue-300">1R · 2R · 3R</span>
          </div>
        </div>
      )}
    </div>
  );
}
