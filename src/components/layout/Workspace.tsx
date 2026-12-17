'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { CopilotSidebar } from '@/components/ai/CopilotSidebar';
import { BacktestReportPanel } from '@/components/chart/BacktestReportPanel';
import { ChartControllerProvider } from '@/components/chart/ChartControllerProvider';
import { ChartToolbar } from '@/components/chart/ChartToolbar';
import { DrawingToolbar } from '@/components/chart/DrawingToolbar';
import { MtfResonanceStrip } from '@/components/chart/MtfResonanceStrip';

const KLineChartView = dynamic(
  () => import('@/components/chart/KLineChartView').then((m) => m.KLineChartView),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-[#0d1117] text-xs text-slate-400">
        正在初始化 KLineChart 图表引擎…
      </div>
    ),
  },
);

export function Workspace() {
  const [mtfTriggerNonce, setMtfTriggerNonce] = useState(0);

  return (
    <ChartControllerProvider>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0d1117] text-slate-100">
        <ChartToolbar />
        <main className="flex min-h-0 flex-1 flex-col md:flex-row">
          <section className="flex min-h-[380px] flex-1 flex-col md:w-3/4 md:flex-none">
            <MtfResonanceStrip onDiagnose={() => setMtfTriggerNonce((n) => n + 1)} />
            <div className="flex min-h-0 flex-1">
              <DrawingToolbar />
              <div className="relative min-w-0 flex-1">
                <KLineChartView />
              </div>
            </div>
            <BacktestReportPanel />
          </section>
          <section className="min-h-[320px] w-full md:h-full md:w-1/4 md:min-w-[300px]">
            <CopilotSidebar mtfTriggerNonce={mtfTriggerNonce} />
          </section>
        </main>
      </div>
    </ChartControllerProvider>
  );
}
