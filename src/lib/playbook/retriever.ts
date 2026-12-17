import type { ChartContext } from '../ai/contextSerializer';
import { chunkPlaybookDoc } from './chunker';
import type { PlaybookChunk, PlaybookDoc, PlaybookRetrievalResult, RetrievedChunk } from './types';

export const PINNED_CHAR_BUDGET = 1200;
export const RETRIEVED_CHAR_BUDGET = 2500;
export const DEFAULT_TOP_K = 4;

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'not', 'but', 'can', 'will',
  '的', '了', '和', '是', '在', '有', '与', '对', '为', '或', '及', '等', '请', '当前', '一个',
]);

/**
 * Bilingual tokenizer:
 * - Lowercased English / alphanumeric tokens (e.g. "ema20", "atr", "rsi14", "sl", "tp")
 * - CJK overlapping bigrams (e.g. "回踩均线" -> "回踩", "踩均", "均线") + unigrams for short words
 */
export function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];

  // English / alphanumeric terms
  const enMatches = lower.match(/[a-z0-9]+/g);
  if (enMatches) {
    for (const t of enMatches) {
      if (t.length >= 2 && !STOPWORDS.has(t)) tokens.push(t);
    }
  }

  // CJK sequences -> bigrams + unigrams
  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      if (run.length === 1) {
        if (!STOPWORDS.has(run)) tokens.push(run);
        continue;
      }
      for (let i = 0; i < run.length; i++) {
        const uni = run[i]!;
        if (!STOPWORDS.has(uni)) tokens.push(uni);
        if (i + 1 < run.length) {
          const bi = run.slice(i, i + 2);
          if (!STOPWORDS.has(bi)) tokens.push(bi);
        }
      }
    }
  }
  return tokens;
}

/**
 * Derive regime keywords from deterministic ChartContext so generic queries like
 * "分析当前盘面" still retrieve relevant trend/entry/RSI/ATR risk rules.
 */
export function buildRegimeQuery(userQuery: string, chartCtx?: ChartContext | null): string {
  const parts = [userQuery, '入场 规则 止损 风控 观望 盈亏比'];
  if (!chartCtx) return parts.join(' ');

  const e20 = chartCtx.indicators.ema20.at(-1);
  const e50 = chartCtx.indicators.ema50.at(-1);
  const r14 = chartCtx.indicators.rsi14.at(-1);
  const a14 = chartCtx.indicators.atr14.at(-1);

  if (e20 != null && e50 != null) {
    if (e20 > e50) parts.push('多头 趋势 EMA20 EMA50 回踩 顺势');
    else parts.push('空头 下跌 EMA20 EMA50 反抽 顺势');
  }
  if (r14 != null) {
    if (r14 >= 70) parts.push('RSI 超买 追高 禁止 背离');
    else if (r14 <= 30) parts.push('RSI 超卖 恐慌 反弹');
    else parts.push('RSI 动能 震荡');
  }
  if (a14 != null) {
    parts.push('ATR 波动 止损 仓位');
  }
  if (chartCtx.swings.highs.length || chartCtx.swings.lows.length) {
    parts.push('支撑 阻力 突破 假突破 摆动高低点');
  }
  return parts.join(' ');
}

/**
 * Deterministic Okapi BM25 ranking over PlaybookChunks.
 */
export function scoreBm25(
  query: string,
  chunks: readonly PlaybookChunk[],
  k1 = 1.5,
  b = 0.75,
): RetrievedChunk[] {
  if (chunks.length === 0) return [];
  const qTokens = Array.from(new Set(tokenize(query)));
  if (qTokens.length === 0) {
    return chunks.map((c) => ({ ...c, score: 0, tier: 'retrieved' as const }));
  }

  // Weight sectionPath higher by repeating it once in the indexed text
  const docTokens = chunks.map((c) => tokenize(`${c.sectionPath} ${c.sectionPath} ${c.content}`));
  const avgDl = docTokens.reduce((sum, t) => sum + t.length, 0) / Math.max(1, chunks.length);
  const N = chunks.length;

  const df = new Map<string, number>();
  for (const toks of docTokens) {
    const uniq = new Set(toks);
    for (const t of uniq) {
      df.set(t, (df.get(t) ?? 0) + 1);
    }
  }

  const scored: RetrievedChunk[] = chunks.map((chunk, idx) => {
    const toks = docTokens[idx]!;
    const dl = toks.length || 1;
    const tf = new Map<string, number>();
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);

    let score = 0;
    for (const qt of qTokens) {
      const f = tf.get(qt) ?? 0;
      if (f === 0) continue;
      const n = df.get(qt) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      // Slightly boost bigrams & multi-char English terms over single CJK chars
      const weight = qt.length >= 2 ? 1.5 : 0.6;
      score += weight * idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * dl) / Math.max(1, avgDl))));
    }
    return { ...chunk, score: Number(score.toFixed(4)), tier: 'retrieved' as const };
  });

  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return scored;
}

export function buildPlaybookPromptBlock(
  pinned: readonly RetrievedChunk[],
  retrieved: readonly RetrievedChunk[],
): string {
  if (pinned.length === 0 && retrieved.length === 0) return '';

  const lines: string[] = [
    '## USER TRADING PLAYBOOK (STRICT ADHERENCE REQUIRED)',
    '你必须严格依据下方用户启用的交易体系与核心铁律评估当前盘面，遵循以下硬性要求：',
    '1. 在给出任何交易计划前，必须先输出精简的【规则核验清单】，逐条标明「符合 / 不符合 / 待确认」，并在每条结论后附显式来源引用，格式：`[依据: 文档名 > 章节名]`。',
    '2. 若当前盘面违反核心铁律或不满足关键入场条件，必须明确得出结论：**「观望 / 不满足入场条件」**，禁止为了给出点位而强行凑单。',
    '3. 严禁编造手册中不存在的规则条款。',
  ];

  if (pinned.length > 0) {
    lines.push('\n### Tier 1 — 核心铁律（Pinned，必须优先遵守）');
    for (const c of pinned) {
      lines.push(`[${c.sectionPath}]\n${c.content}`);
    }
  }

  if (retrieved.length > 0) {
    lines.push('\n### Tier 2 — 本次盘面命中的交易规则片段（BM25 检索）');
    for (const c of retrieved) {
      lines.push(`[${c.sectionPath}]\n${c.content}`);
    }
  }

  return lines.join('\n\n');
}

export function retrievePlaybookContext(opts: {
  docs: readonly PlaybookDoc[];
  userQuery: string;
  chartContext?: ChartContext | null;
  topK?: number;
  pinnedBudget?: number;
  retrievedBudget?: number;
}): PlaybookRetrievalResult {
  const activeDocs = opts.docs.filter((d) => d.enabled && d.content.trim().length > 0);
  if (activeDocs.length === 0) {
    return {
      hasActivePlaybook: false,
      pinnedChunks: [],
      retrievedChunks: [],
      allChunks: [],
      promptBlock: '',
    };
  }

  const pinnedBudget = opts.pinnedBudget ?? PINNED_CHAR_BUDGET;
  const retrievedBudget = opts.retrievedBudget ?? RETRIEVED_CHAR_BUDGET;
  const topK = opts.topK ?? DEFAULT_TOP_K;

  // Tier 1: pinned docs (always injected, capped by pinnedBudget)
  const pinnedChunks: RetrievedChunk[] = [];
  let pinnedUsed = 0;
  for (const doc of activeDocs.filter((d) => d.isPinned)) {
    for (const c of chunkPlaybookDoc(doc)) {
      if (pinnedUsed >= pinnedBudget) break;
      const remain = pinnedBudget - pinnedUsed;
      const text = c.content.length <= remain ? c.content : `${c.content.slice(0, Math.max(0, remain - 1))}…`;
      if (!text.trim()) break;
      pinnedChunks.push({ ...c, content: text, score: 100, tier: 'pinned' });
      pinnedUsed += text.length;
    }
  }

  // Tier 2: hybrid BM25 retrieval across non-pinned active docs
  const candidateChunks = activeDocs
    .filter((d) => !d.isPinned)
    .flatMap((d) => chunkPlaybookDoc(d));

  const query = buildRegimeQuery(opts.userQuery, opts.chartContext);
  const ranked = scoreBm25(query, candidateChunks);

  const retrievedChunks: RetrievedChunk[] = [];
  let retrievedUsed = 0;
  for (const c of ranked) {
    if (retrievedChunks.length >= topK) break;
    if (retrievedUsed >= retrievedBudget) break;
    const remain = retrievedBudget - retrievedUsed;
    if (c.content.length > remain && retrievedChunks.length > 0) continue;
    const text = c.content.length <= remain ? c.content : `${c.content.slice(0, Math.max(0, remain - 1))}…`;
    retrievedChunks.push({ ...c, content: text });
    retrievedUsed += text.length;
  }

  const allChunks = [...pinnedChunks, ...retrievedChunks];
  return {
    hasActivePlaybook: true,
    pinnedChunks,
    retrievedChunks,
    allChunks,
    promptBlock: buildPlaybookPromptBlock(pinnedChunks, retrievedChunks),
  };
}
