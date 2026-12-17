'use client';

import { useRef, useState, type ChangeEvent } from 'react';
import { BookPlus, Edit3, FileUp, Pin, Plus, Save, Sparkles, Trash2, X } from 'lucide-react';
import { nanoid } from 'nanoid';
import { chunkPlaybookDoc } from '@/lib/playbook/chunker';
import type { PlaybookDoc } from '@/lib/playbook/types';
import { usePlaybookStore } from '@/lib/store/playbookStore';

export function PlaybookManager() {
  const docs = usePlaybookStore((s) => s.docs);
  const upsertDoc = usePlaybookStore((s) => s.upsertDoc);
  const toggleEnabled = usePlaybookStore((s) => s.toggleEnabled);
  const togglePinned = usePlaybookStore((s) => s.togglePinned);
  const deleteDoc = usePlaybookStore((s) => s.deleteDoc);
  const importSamplePlaybook = usePlaybookStore((s) => s.importSamplePlaybook);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [editing, setEditing] = useState<PlaybookDoc | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 2200);
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    let count = 0;
    for (const file of Array.from(files)) {
      const content = await file.text();
      if (!content.trim()) continue;
      await upsertDoc({
        id: nanoid(10),
        title: file.name.replace(/\.(md|txt)$/i, ''),
        content,
        enabled: true,
        isPinned: false,
        updatedAt: Date.now(),
      });
      count += 1;
    }
    e.target.value = '';
    if (count > 0) flash(`已导入 ${count} 份本地文档`);
  };

  const startNewNote = () => {
    setEditing({
      id: nanoid(10),
      title: '我的交易规则笔记',
      content: '## 入场条件\n- \n\n## 止损与风控\n- ',
      enabled: true,
      isPinned: false,
      updatedAt: Date.now(),
    });
  };

  const saveEdit = async () => {
    if (!editing || !editing.title.trim() || !editing.content.trim()) return;
    await upsertDoc({
      ...editing,
      title: editing.title.trim(),
      content: editing.content.trim(),
    });
    setEditing(null);
    flash('已保存到本地 IndexedDB');
  };

  const handleImportSample = async () => {
    await importSamplePlaybook();
    flash('已导入示例交易体系与核心铁律');
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden" data-testid="playbook-manager">
      {/* Action bar */}
      <div className="space-y-2 border-b border-slate-800/80 bg-[#0e131f] p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.txt,text/markdown,text/plain"
            multiple
            onChange={(e) => void handleFileUpload(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            data-testid="upload-playbook-btn"
            className="flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-indigo-500/60"
          >
            <FileUp className="h-3 w-3 text-indigo-400" />
            导入 .md/.txt
          </button>

          <button
            type="button"
            onClick={startNewNote}
            data-testid="new-playbook-btn"
            className="flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-indigo-500/60"
          >
            <Plus className="h-3 w-3" />
            新建笔记
          </button>

          <button
            type="button"
            onClick={() => void handleImportSample()}
            data-testid="import-sample-playbook-btn"
            className="flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25"
          >
            <Sparkles className="h-3 w-3" />
            导入示例交易体系
          </button>
        </div>

        <p className="text-[10px] leading-relaxed text-slate-400">
          所有手册仅存本机浏览器 IndexedDB。对话时自动注入「置顶铁律」+ 中英文 BM25 检索命中的规则片段，AI 须逐条核验并标注来源。
        </p>

        {notice && (
          <div className="rounded bg-emerald-950/60 px-2 py-1 text-[11px] text-emerald-300 ring-1 ring-emerald-500/30">
            {notice}
          </div>
        )}
      </div>

      {/* Editor or List */}
      {editing ? (
        <div className="flex flex-1 flex-col space-y-2.5 overflow-y-auto p-3" data-testid="playbook-editor">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">编辑交易文档</span>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <input
            type="text"
            value={editing.title}
            onChange={(e) => setEditing({ ...editing, title: e.target.value })}
            placeholder="文档标题"
            className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
          />

          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={editing.isPinned}
              onChange={(e) => setEditing({ ...editing, isPinned: e.target.checked })}
              className="accent-amber-500"
            />
            <span>设为「核心铁律（Pinned）」（每轮对话无条件注入，上限 1200 字）</span>
          </label>

          <textarea
            value={editing.content}
            onChange={(e) => setEditing({ ...editing, content: e.target.value })}
            rows={12}
            placeholder="粘贴或编写 Markdown 交易规则（支持 # / ## / ### 章节分块）"
            className="flex-1 resize-y rounded-md border border-slate-700 bg-slate-950 p-2.5 font-mono text-[11px] leading-relaxed text-slate-100 focus:border-indigo-500 focus:outline-none"
          />

          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>
              {editing.content.length} 字符 · 预计 {chunkPlaybookDoc(editing).length} 个分块
            </span>
            <button
              type="button"
              onClick={() => void saveEdit()}
              className="flex items-center gap-1 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              <Save className="h-3.5 w-3.5" />
              保存文档
            </button>
          </div>
        </div>
      ) : docs.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-5 text-center">
          <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl bg-slate-800/80 text-slate-400">
            <BookPlus className="h-5 w-5" />
          </div>
          <p className="text-xs font-medium text-slate-300">尚未导入交易体系文档</p>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
            导入你的 Markdown 交易手册或点击上方「导入示例交易体系」，即可让 AI 按你的规则逐条核验盘面。
          </p>
        </div>
      ) : (
        <div className="flex-1 space-y-2 overflow-y-auto p-2.5" data-testid="playbook-doc-list">
          {docs.map((doc) => {
            const chunks = chunkPlaybookDoc(doc);
            return (
              <div
                key={doc.id}
                data-testid={`playbook-doc-${doc.id}`}
                className={`rounded-lg border p-2.5 transition ${
                  doc.enabled
                    ? 'border-slate-700/90 bg-[#141b2b]'
                    : 'border-slate-800/70 bg-slate-950/60 opacity-60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-slate-100">{doc.title}</span>
                      {doc.isPinned && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                          <Pin className="h-2.5 w-2.5" /> 铁律
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      {doc.content.length} 字 · {chunks.length} 个章节分块
                    </div>
                  </div>

                  {/* Enable switch */}
                  <button
                    type="button"
                    onClick={() => void toggleEnabled(doc.id)}
                    data-testid={`playbook-toggle-${doc.id}`}
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                      doc.enabled
                        ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {doc.enabled ? '已启用' : '已停用'}
                  </button>
                </div>

                <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                  {doc.content.replace(/^#+\s*/gm, '')}
                </p>

                <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-slate-800/70 pt-1.5">
                  <button
                    type="button"
                    onClick={() => void togglePinned(doc.id)}
                    className={`flex items-center gap-1 rounded px-2 py-0.5 text-[10px] transition ${
                      doc.isPinned
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                    }`}
                    title="切换是否作为核心铁律置顶注入"
                  >
                    <Pin className="h-3 w-3" />
                    {doc.isPinned ? '取消铁律' : '设为铁律'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing(doc)}
                    className="flex items-center gap-1 rounded px-2 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                  >
                    <Edit3 className="h-3 w-3" /> 编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteDoc(doc.id)}
                    className="flex items-center gap-1 rounded px-2 py-0.5 text-[10px] text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" /> 删除
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
