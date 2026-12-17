'use client';

import { useState } from 'react';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { PERSONA_PRESETS } from '@/lib/ai/personas';
import { useSettingsStore } from '@/lib/store/settingsStore';

export function PersonaSelect() {
  const personaId = useSettingsStore((s) => s.personaId);
  const customPrompts = useSettingsStore((s) => s.customPrompts);
  const setPersonaId = useSettingsStore((s) => s.setPersonaId);
  const setCustomPrompt = useSettingsStore((s) => s.setCustomPrompt);
  const resetCustomPrompt = useSettingsStore((s) => s.resetCustomPrompt);

  const [editing, setEditing] = useState(false);

  const preset = PERSONA_PRESETS.find((p) => p.id === personaId) ?? PERSONA_PRESETS[0]!;
  const currentPrompt = customPrompts[personaId] ?? preset.prompt;
  const isCustomized = Boolean(customPrompts[personaId]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <select
          value={personaId}
          onChange={(e) => setPersonaId(e.target.value)}
          aria-label="分析流派预设"
          data-testid="persona-select"
          className="min-w-0 flex-1 rounded-md border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
        >
          {PERSONA_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          title="编辑 System Prompt"
          className={`rounded-md border p-1.5 transition ${
            editing || isCustomized
              ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-300'
              : 'border-slate-700/80 bg-slate-900 text-slate-400 hover:text-slate-200'
          }`}
        >
          {editing ? <X className="h-3.5 w-3.5" /> : <SlidersHorizontal className="h-3.5 w-3.5" />}
        </button>
      </div>

      {editing && (
        <div className="rounded-md border border-slate-700/80 bg-slate-950 p-2">
          <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
            <span>System Prompt（{preset.name}）</span>
            {isCustomized && (
              <button
                type="button"
                onClick={() => resetCustomPrompt(personaId)}
                className="flex items-center gap-1 text-amber-400 hover:text-amber-300"
              >
                <RotateCcw className="h-3 w-3" /> 恢复默认
              </button>
            )}
          </div>
          <textarea
            value={currentPrompt}
            onChange={(e) => setCustomPrompt(personaId, e.target.value)}
            rows={5}
            className="w-full resize-y rounded border border-slate-800 bg-slate-900 p-2 text-[11px] leading-relaxed text-slate-200 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      )}
    </div>
  );
}
