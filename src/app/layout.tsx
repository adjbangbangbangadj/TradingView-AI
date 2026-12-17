import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'AI Chart Studio (BYOK)',
  description: 'Professional TradingView-style AI charting studio with BYOK LLM support and live KLineChart tool calling.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" className="dark">
      <body className="overflow-hidden bg-[#0d1117] text-slate-100 antialiased">{children}</body>
    </html>
  );
}
