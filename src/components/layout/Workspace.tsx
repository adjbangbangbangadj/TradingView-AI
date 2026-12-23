'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { CopilotSidebar } from '@/components/ai/CopilotSidebar';
import { BacktestReportPanel } from '@/components/chart/BacktestReportPanel';
import { ChartControllerProvider } from '@/components/chart/ChartControllerProvider';
import { ChartToolbar } from '@/components/chart/ChartToolbar';
import { DrawingToolbar } from '@/components/chart/DrawingToolbar';
import { MtfResonanceStrip } from '@/components/chart/MtfResonanceStrip';
import type { AlertLogEntry } from '@/lib/store/alertStore';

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
  const [searchNonce, setSearchNonce] = useState(0);
  const [mtfTriggerNonce, setMtfTriggerNonce] = useState(0);
  const [planEvalTrigger, setPlanEvalTrigger] = useState<{ nonce: number; prompt: string }>({
    nonce: 0,
    prompt: '',
  });
  const [jumpRequest, setJumpRequest] = useState<{ nonce: number; entry: AlertLogEntry | null }>({
    nonce: 0,
    entry: null,
  });

  const triggerAiPrompt = (prompt: string) =>
    setPlanEvalTrigger((prev) => ({ nonce: prev.nonce + 1, prompt }));

  return (
    <ChartControllerProvider>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0d1117] text-slate-100">
        <ChartToolbar
          onSearch={() => setSearchNonce((n) => n + 1)}
          onJumpToAlert={(entry) =>
            setJumpRequest((prev) => ({ nonce: prev.nonce + 1, entry }))
          }
          onDiagnoseAlert={triggerAiPrompt}
        />
        <main className="flex min-h-0 flex-1 flex-col md:flex-row">
          <section className="flex min-h-0 min-w-0 flex-1 flex-col">
            <MtfResonanceStrip onDiagnose={() => setMtfTriggerNonce((n) => n + 1)} />
            <div className="flex min-h-0 flex-1">
              <DrawingToolbar />
              <div className="relative min-w-0 flex-1">
                <KLineChartView
                  onEvaluatePlan={triggerAiPrompt}
                  jumpRequest={jumpRequest}
                />
              </div>
            </div>
            <BacktestReportPanel />
          </section>
          <section className="h-[43%] min-h-0 w-full shrink-0 md:h-full md:w-[clamp(310px,25vw,396px)]">
            <CopilotSidebar
              searchNonce={searchNonce}
              mtfTriggerNonce={mtfTriggerNonce}
              planEvalTrigger={planEvalTrigger}
            />
          </section>
        </main>
      </div>
    </ChartControllerProvider>
  );
}
