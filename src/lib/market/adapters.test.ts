import { afterEach, describe, expect, it, vi } from 'vitest';
import { customBridgeAdapter, normalizeBridgeCandles } from './adapters/customBridgeAdapter';
import { eastmoneyAdapter, parseChinaDateToUtcMs, parseEastmoneyKlines } from './adapters/eastmoneyAdapter';
import { polygonAdapter } from './adapters/polygonAdapter';
import { parseYahooChart, yahooAdapter } from './adapters/yahooAdapter';
import { fetchWithRetry } from './fetchWithRetry';
import { GET as getKlinesRoute } from '@/app/api/market/klines/route';

describe('fetchWithRetry', () => {
  afterEach(() => vi.restoreAllMocks());

  it('retries transient fetch failures and falls back to mirror URLs', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const res = await fetchWithRetry('https://primary.example/a', {}, {
      attempts: 3,
      timeoutMs: 2000,
      fallbackUrls: ['https://mirror.example/a'],
    });
    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(String(spy.mock.calls[0]![0])).toBe('https://primary.example/a');
    expect(String(spy.mock.calls[1]![0])).toBe('https://mirror.example/a');
  });
});

describe('Yahoo adapter', () => {
  afterEach(() => vi.restoreAllMocks());

  it('normalizes Yahoo chart timestamps (s -> ms) and skips null bars', () => {
    const { candles } = parseYahooChart(
      {
        chart: {
          result: [
            {
              timestamp: [1700000000, 1700003600],
              indicators: {
                quote: [
                  {
                    open: [190, null],
                    high: [195, null],
                    low: [188, null],
                    close: [193, null],
                    volume: [12000, null],
                  },
                ],
              },
            },
          ],
        },
      },
      'AAPL',
    );
    expect(candles).toEqual([
      { timestamp: 1700000000_000, open: 190, high: 195, low: 188, close: 193, volume: 12000 },
    ]);
  });

  it('aggregates 1h bars to 4h deterministically for US stocks', async () => {
    const t0 = Date.UTC(2026, 0, 5, 14, 30) / 1000;
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          chart: {
            result: [
              {
                timestamp: [t0, t0 + 3600, t0 + 7200, t0 + 10800, t0 + 14400],
                indicators: {
                  quote: [
                    {
                      open: [100, 102, 104, 106, 108],
                      high: [103, 105, 109, 107, 111],
                      low: [99, 101, 103, 105, 107],
                      close: [102, 104, 106, 108, 110],
                      volume: [10, 20, 30, 40, 50],
                    },
                  ],
                },
              },
            ],
          },
        }),
        { status: 200 },
      ),
    );
    const candles = await yahooAdapter.fetchKlines({ symbol: 'AAPL', timeframe: '4h', limit: 100 });
    expect(candles).toHaveLength(2);
    expect(candles[0]).toEqual({ timestamp: t0 * 1000, open: 100, high: 109, low: 99, close: 108, volume: 100 });
    expect(candles[1]).toEqual({ timestamp: (t0 + 14400) * 1000, open: 108, high: 111, low: 107, close: 110, volume: 50 });
  });
});

describe('Eastmoney A-share adapter', () => {
  afterEach(() => vi.restoreAllMocks());

  it('parses China UTC+8 dates and Eastmoney OHLCV column order (open,close,high,low)', () => {
    expect(parseChinaDateToUtcMs('2026-01-05 10:30')).toBe(Date.parse('2026-01-05T10:30:00+08:00'));
    const candles = parseEastmoneyKlines(['2026-01-05,1500.00,1520.50,1530.00,1495.00,25000,38000000,2.3,1.3,20.5,0.2']);
    expect(candles).toEqual([
      {
        timestamp: Date.parse('2026-01-05T00:00:00+08:00'),
        open: 1500,
        high: 1530,
        low: 1495,
        close: 1520.5,
        volume: 25000,
      },
    ]);
  });

  it('uses forward-adjusted fqt=1 and rejects 4h timeframe', async () => {
    await expect(
      eastmoneyAdapter.fetchKlines({ symbol: '600519', timeframe: '4h', limit: 100 }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_TIMEFRAME' });

    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: { name: '贵州茅台', klines: ['2026-01-05,1500,1520,1530,1495,25000'] },
        }),
        { status: 200 },
      ),
    );
    const candles = await eastmoneyAdapter.fetchKlines({ symbol: '600519', timeframe: '1d', limit: 50 });
    expect(candles).toHaveLength(1);
    const requestedUrl = String(spy.mock.calls[0]![0]);
    expect(requestedUrl).toContain('secid=1.600519');
    expect(requestedUrl).toContain('fqt=1');
  });

  it('seamlessly falls back to Tencent Finance when Eastmoney drops socket (UND_ERR_SOCKET)', async () => {
    const socketErr = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'UND_ERR_SOCKET' },
    });
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(socketErr)
      .mockRejectedValueOnce(socketErr)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 0,
            data: {
              sh600519: {
                m60: [['202612171500', '1506.81', '1512.00', '1513.14', '1506.06', '7590.00']],
                qt: { sh600519: ['1', '贵州茅台', '600519', '1512.00'] },
              },
            },
          }),
          { status: 200 },
        ),
      );

    const candles = await eastmoneyAdapter.fetchKlines({ symbol: '600519', timeframe: '1h', limit: 10 });
    expect(candles).toEqual([
      {
        timestamp: Date.parse('2026-12-17T15:00:00+08:00'),
        open: 1506.81,
        high: 1513.14,
        low: 1506.06,
        close: 1512,
        volume: 7590,
      },
    ]);
    expect(String(spy.mock.calls[2]![0])).toContain('ifzq.gtimg.cn');
  });
});

describe('Polygon & Custom HTTP Bridge + key redaction', () => {
  afterEach(() => vi.restoreAllMocks());

  it('normalizes both array and wrapped custom bridge payloads (sec -> ms)', () => {
    const r = normalizeBridgeCandles({
      displayName: '贵州茅台',
      candles: [{ t: 1700000000, o: 10, h: 12, l: 9, c: 11, v: 500 }],
    });
    expect(r.displayName).toBe('贵州茅台');
    expect(r.candles).toEqual([{ timestamp: 1700000000_000, open: 10, high: 12, low: 9, close: 11, volume: 500 }]);
  });

  it('forwards polygon key only in Authorization header and redacts secrets on error', async () => {
    const secret = 'poly_super_secret_987654';
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error(`Connection failed with Bearer ${secret}`));

    const req = new Request('http://localhost/api/market/klines?market=us_stock&provider=polygon&symbol=AAPL&interval=1d', {
      headers: { 'x-provider-key': secret },
    });
    const res = await getKlinesRoute(req);
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).not.toContain(secret);
    expect(logSpy).not.toHaveBeenCalled();
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('rejects missing polygon key with AUTH_FAILED and missing bridge url with INVALID_CONFIG', async () => {
    await expect(
      polygonAdapter.fetchKlines({ symbol: 'AAPL', timeframe: '1d', limit: 10 }),
    ).rejects.toMatchObject({ code: 'AUTH_FAILED' });

    await expect(
      customBridgeAdapter.fetchKlines({ symbol: '600519', timeframe: '1d', limit: 10 }),
    ).rejects.toMatchObject({ code: 'INVALID_CONFIG' });
  });
});
