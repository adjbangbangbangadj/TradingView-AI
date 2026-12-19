import { describe, expect, it } from 'vitest';
import { filterIndicators, indicators, readFavorites, toggleSaved, type IndicatorFilter } from './indicatorMenu';

function search(query: string, filter: IndicatorFilter = 'all', favorites: string[] = []) {
  return filterIndicators(indicators, filter, query, new Set(favorites), new Set(['VWAP', 'VOL']))
    .map(item => item.id);
}

describe('indicator menu', () => {
  it('retains all original studies and ranks a matching code before partial matches', () => {
    expect(search('')).toEqual(['FVG', 'VWAP', 'EMA', 'MA', 'BOLL', 'VOL', 'RSI', 'MACD', 'TP']);
    for (const item of indicators) expect(search(item.id.toLowerCase())[0]).toBe(item.id);
  });

  it.each([
    ['tp2Max', 'TP'], ['2.618', 'TP'], ['盈亏比', 'TP'], ['布林带', 'BOLL'],
    ['Fair value gap', 'FVG'], ['FVG 回补', 'FVG'], ['成交量加权', 'VWAP'], ['vw_ap', 'VWAP'],
  ])('searches for %s', (term, id) => {
    expect(search(term)).toEqual([id]);
  });

  it('filters within a category and keeps active state independent of saved items', () => {
    expect(search('', 'main')).toEqual(['FVG', 'VWAP', 'EMA', 'MA', 'BOLL']);
    expect(search('', 'pane')).toEqual(['VOL', 'RSI', 'MACD']);
    expect(search('', 'drawing')).toEqual(['TP']);
    expect(search('rsi', 'main')).toEqual([]);
    const ids = toggleSaved(['FVG'], 'TP');
    const restored = readFavorites(JSON.stringify(ids));
    expect(search('tp', 'favorites', restored)).toEqual(['TP']);
    expect(search('', 'favorites', toggleSaved(restored, 'TP'))).toEqual(['FVG']);
    expect(search('', 'active', restored)).toEqual(['VWAP', 'VOL']);
  });

  it('reads malformed local preferences safely and preserves custom IDs', () => {
    for (const raw of [null, 'null', 'oops', '{}']) expect(readFavorites(raw)).toEqual([]);
    expect(readFavorites('["FVG","FVG","",1,null,"custom:mine"]')).toEqual(['FVG', 'custom:mine']);
  });
});
