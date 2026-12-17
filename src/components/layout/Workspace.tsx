'use client';

import dynamic from 'next/dynamic';
import { CopilotSidebar } from '@/components/ai/CopilotSidebar';
import { ChartControllerProvider } from '@/components/chart/ChartControllerProvider';
import { ChartToolbar } from '@/components/chart/ChartToolbar';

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
  return (
    <ChartControllerProvider>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0d1117] text-slate-100">
        <ChartToolbar />
        <main className="flex min-h-0 flex-1 flex-col md:flex-row">
          <section className="relative min-h-[380px] flex-1 md:w-3/4 md:flex-none">
            <KLineChartView />
          </section>
          <section className="min-h-[320px] w-full md:h-full md:w-1/4 md:min-w-[300px]">
            <CopilotSidebar />
          </section>
        </main>
      </div>
    </ChartControllerProvider>
  );
}
