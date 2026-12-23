import { describe, expect, it } from 'vitest';
import {
  isDomesticDirectHost,
  matchesNoProxy,
  shouldBypassProxy,
} from './wsFactory';

describe('isDomesticDirectHost', () => {
  it('matches eastmoney, gtimg, and sina domains including nested mirrors', () => {
    expect(isDomesticDirectHost('eastmoney.com')).toBe(true);
    expect(isDomesticDirectHost('82.push2.eastmoney.com')).toBe(true);
    expect(isDomesticDirectHost('push2his.eastmoney.com')).toBe(true);
    expect(isDomesticDirectHost('searchapi.eastmoney.com')).toBe(true);
    expect(isDomesticDirectHost('ifzq.gtimg.cn')).toBe(true);
    expect(isDomesticDirectHost('hq.sinajs.cn')).toBe(true);

    expect(isDomesticDirectHost('stream.data.alpaca.markets')).toBe(false);
    expect(isDomesticDirectHost('data-stream.binance.vision')).toBe(false);
    expect(isDomesticDirectHost('noteastmoney.com')).toBe(false);
  });
});

describe('matchesNoProxy', () => {
  it('supports wildcard, exact host, suffix, and leading-dot rules', () => {
    expect(matchesNoProxy('example.com', '*')).toBe(true);
    expect(matchesNoProxy('api.example.com', 'example.com')).toBe(true);
    expect(matchesNoProxy('api.example.com', '.example.com')).toBe(true);
    expect(matchesNoProxy('example.com', '.example.com')).toBe(true);
    expect(matchesNoProxy('other.com', 'foo.com, bar.com')).toBe(false);
    expect(matchesNoProxy('api.foo.com', 'bar.com, foo.com:443')).toBe(true);
  });
});

describe('shouldBypassProxy', () => {
  const proxyEnv: Record<string, string | undefined> = { HTTPS_PROXY: 'http://127.0.0.1:7890' };

  it('bypasses eastmoney / gtimg / sina / loopback by default even when HTTPS_PROXY is set', () => {
    expect(shouldBypassProxy('https://push2.eastmoney.com/api/qt/stock/sse', proxyEnv)).toBe(true);
    expect(shouldBypassProxy('https://82.push2.eastmoney.com/api/qt/stock/get', proxyEnv)).toBe(true);
    expect(shouldBypassProxy('https://push2his.eastmoney.com/api/qt/stock/kline/get', proxyEnv)).toBe(true);
    expect(shouldBypassProxy('https://searchapi.eastmoney.com/api/suggest/get', proxyEnv)).toBe(true);
    expect(shouldBypassProxy('https://ifzq.gtimg.cn/appstock/app/kline/mkline', proxyEnv)).toBe(true);
    expect(shouldBypassProxy('http://127.0.0.1:8000/klines', proxyEnv)).toBe(true);
    expect(shouldBypassProxy('http://localhost:3000/api/health', proxyEnv)).toBe(true);
  });

  it('allows explicit EASTMONEY_USE_PROXY=1 override and respects NO_PROXY for overseas hosts', () => {
    expect(
      shouldBypassProxy('https://push2.eastmoney.com/api/qt/stock/sse', {
        ...proxyEnv,
        EASTMONEY_USE_PROXY: '1',
      }),
    ).toBe(false);

    // Overseas hosts keep using proxy unless excluded by NO_PROXY
    expect(shouldBypassProxy('wss://stream.data.alpaca.markets/v2/iex', proxyEnv)).toBe(false);
    expect(
      shouldBypassProxy('wss://stream.data.alpaca.markets/v2/iex', {
        ...proxyEnv,
        NO_PROXY: 'alpaca.markets',
      }),
    ).toBe(true);
  });
});
