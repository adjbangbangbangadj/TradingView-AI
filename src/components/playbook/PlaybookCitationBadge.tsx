'use client';

import { useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Pin } from 'lucide-react';
import type { RetrievedChunk } from '@/lib/playbook/types';

export function PlaybookCitationBadge({ chunks }: { chunks: RetrievedChunk[] }) {
  const [open, setOpen] = useState(false);
  if (!chunks || chunks.length === 0) return null;

  const pinnedCount = chunks.filter((c) => c.tier === 'pinned').length;
  const ragCount = chunks.length - pinnedCount;

  return (
    <div
      className="mb-2 rounded-md border border-indigo-500/30 bg-indigo-950/30 text-[11px]"
      data-testid="playbook-citation-badge"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        data-testid="playbook-citation-toggle"
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-indigo-200 transition hover:bg-indigo-500/10"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <BookOpen className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
          <span className="truncate font-medium">
            本次命中规则片段 ({chunks.length})
          </span>
          <span className="hidden text-[10px] text-indigo-300/70 sm:inline">
            {pinnedCount > 0 ? `铁律 ${pinnedCount}` : ''}
            {pinnedCount > 0 && ragCount > 0 ? ' · ' : ''}
            {ragCount > 0 ? `检索 ${ragCount}` : ''}
          </span>
        </div>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
        )}
      </button>

      {open && (
        <div
          className="space-y-1.5 border-t border-indigo-500/20 px-2.5 py-2"
          data-testid="playbook-citation-list"
        >
          {chunks.map((c) => (
            <div key={c.id} className="rounded bg-slate-950/70 p-2 text-[11px]">
              <div className="mb-1 flex items-center justify-between gap-1.5">
                <span className="truncate font-medium text-slate-200">{c.sectionPath}</span>
                {c.tier === 'pinned' ? (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                    <Pin className="h-2.5 w-2.5" /> 铁律
                  </span>
                ) : (
                  <span className="shrink-0 rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                    BM25 {c.score.toFixed(2)}
                  </span>
                )}
              </div>
              <p className="line-clamp-4 whitespace-pre-wrap text-[10px] leading-relaxed text-slate-400">
                {c.content}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
