import type { CustomIndicatorDef } from './types';

export const SAMPLE_CUSTOM_INDICATOR: Omit<CustomIndicatorDef, 'createdAt' | 'updatedAt'> = {
  id: 'ema_spread_momentum',
  name: 'EMA 差值动能 (12/26)',
  shortName: 'EMADIFF',
  pane: 'sub',
  enabled: true,
  figures: [
    { key: 'diff', title: 'DIFF: ', type: 'bar', color: '#38bdf8', baseValue: 0 },
    { key: 'signal', title: 'SIG: ', type: 'line', color: '#f59e0b' },
  ],
  code: `const closes = candles.map((c) => c.close);
const fast = helpers.ema(closes, 12);
const slow = helpers.ema(closes, 26);
const diff = closes.map((_, i) =>
  fast[i] !== null && slow[i] !== null ? fast[i] - slow[i] : null
);
const validDiff = diff.map((v) => (v === null ? 0 : v));
const signal = helpers.ema(validDiff, 9);
return candles.map((_, i) => ({
  diff: diff[i],
  signal: diff[i] !== null ? signal[i] : null,
}));`,
};

export const SAMPLE_BACKTEST_STRATEGY = {
  name: '双均线金叉死叉 (EMA 12/26)',
  code: `const closes = candles.map((c) => c.close);
const fast = helpers.ema(closes, 12);
const slow = helpers.ema(closes, 26);
const golden = helpers.crossOver(fast, slow);
const death = helpers.crossUnder(fast, slow);
return candles.map((_, i) => {
  if (golden[i]) return 'BUY';
  if (death[i]) return 'SELL';
  return 'HOLD';
});`,
  initialCapital: 10000,
  feeBps: 10,
  slippageBps: 5,
  barLimit: 500,
};
