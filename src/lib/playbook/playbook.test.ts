import { describe, expect, it } from 'vitest';
import { chunkPlaybookDoc } from './chunker';
import { buildChartContext } from '../ai/contextSerializer';
import { retrievePlaybookContext, scoreBm25, tokenize } from './retriever';
import { SAMPLE_CORE_RULES, SAMPLE_PLAYBOOK_DOC } from './samplePlaybook';
import type { Candle } from '../types';

describe('chunkPlaybookDoc', () => {
  it('preserves Markdown heading hierarchy in sectionPath and respects chunk size limits', () => {
    const chunks = chunkPlaybookDoc(SAMPLE_PLAYBOOK_DOC, 260);
    expect(chunks.length).toBeGreaterThanOrEqual(5);
    expect(chunks.some((c) => c.sectionPath.includes('双均线回踩 + ATR 风控手册 > 入场条件（回踩确认）'))).toBe(true);
    expect(chunks.every((c) => c.content.length <= 260)).toBe(true);
  });
});

describe('bilingual tokenizer & BM25 retriever', () => {
  it('extracts both English terms and CJK bigrams', () => {
    const toks = tokenize('回踩 EMA20 止损 ATR14');
    expect(toks).toContain('ema20');
    expect(toks).toContain('atr14');
    expect(toks).toContain('回踩');
    expect(toks).toContain('止损');
  });

  it('ranks the matching section above unrelated sections for both Chinese and English queries', () => {
    const chunks = chunkPlaybookDoc(SAMPLE_PLAYBOOK_DOC);
    const atrHits = scoreBm25('ATR14 止损 仓位 1% 噪音扫损', chunks);
    expect(atrHits[0]!.sectionPath).toContain('止损与仓位');

    const tpHits = scoreBm25('Break-even 移动追踪止盈 TP1 1.5R', chunks);
    expect(tpHits[0]!.sectionPath).toContain('止盈与盈亏比');
  });

  it('injects Tier 1 pinned rules + Tier 2 retrieved chunks within strict character budgets', () => {
    const candles: Candle[] = Array.from({ length: 60 }, (_, i) => ({
      timestamp: 1700000000000 + i * 900_000,
      open: 100 + i,
      high: 102 + i,
      low: 99 + i,
      close: 101 + i,
      volume: 100,
    }));
    const chartContext = buildChartContext({
      symbol: 'BTCUSDT',
      timeframe: '15m',
      candles,
      overlays: [],
      priceChange24hPct: 2.5,
    });

    const result = retrievePlaybookContext({
      docs: [SAMPLE_CORE_RULES, SAMPLE_PLAYBOOK_DOC],
      userQuery: '现在 RSI 超买了吗？能不能追多？止损怎么设？',
      chartContext,
      pinnedBudget: 1200,
      retrievedBudget: 1200,
      topK: 3,
    });

    expect(result.hasActivePlaybook).toBe(true);
    expect(result.pinnedChunks.length).toBeGreaterThan(0);
    expect(result.retrievedChunks.length).toBeLessThanOrEqual(3);
    expect(result.pinnedChunks.reduce((s, c) => s + c.content.length, 0)).toBeLessThanOrEqual(1200);
    expect(result.retrievedChunks.reduce((s, c) => s + c.content.length, 0)).toBeLessThanOrEqual(1200);
    expect(result.promptBlock).toContain('USER TRADING PLAYBOOK');
    expect(result.promptBlock).toContain('[依据: 文档名 > 章节名]');
    expect(result.promptBlock).toContain('观望 / 不满足入场条件');
  });

  it('returns inactive result when all docs are disabled', () => {
    const disabled = { ...SAMPLE_PLAYBOOK_DOC, enabled: false };
    const result = retrievePlaybookContext({ docs: [disabled], userQuery: '分析盘面' });
    expect(result.hasActivePlaybook).toBe(false);
    expect(result.promptBlock).toBe('');
  });
});
