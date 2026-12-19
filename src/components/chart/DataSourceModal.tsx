'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Database, Eye, EyeOff, Loader2, Wifi, X, XCircle, Zap } from 'lucide-react';
import { testMarketDataSource, type DataSourceTestResult } from '@/lib/market/client';
import {
  useDataSourceStore,
  type AlpacaFeedId,
  type CryptoProviderId,
  type UsStockProviderId,
} from '@/lib/store/dataSourceStore';
import type { MarketType, ProviderId } from '@/lib/types';

export function DataSourceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const cryptoProvider = useDataSourceStore((s) => s.cryptoProvider);
  const usStockProvider = useDataSourceStore((s) => s.usStockProvider);
  const finnhubApiKey = useDataSourceStore((s) => s.finnhubApiKey);
  const alpacaApiKey = useDataSourceStore((s) => s.alpacaApiKey);
  const alpacaApiSecret = useDataSourceStore((s) => s.alpacaApiSecret);
  const alpacaFeed = useDataSourceStore((s) => s.alpacaFeed);
  const polygonApiKey = useDataSourceStore((s) => s.polygonApiKey);
  const cnAShareProvider = useDataSourceStore((s) => s.cnAShareProvider);
  const customBridgeUrl = useDataSourceStore((s) => s.customBridgeUrl);
  const customBridgeStreamUrl = useDataSourceStore((s) => s.customBridgeStreamUrl);
  const customBridgeKey = useDataSourceStore((s) => s.customBridgeKey);
  const setCryptoConfig = useDataSourceStore((s) => s.setCryptoConfig);
  const setUsStockConfig = useDataSourceStore((s) => s.setUsStockConfig);
  const setCnAShareConfig = useDataSourceStore((s) => s.setCnAShareConfig);

  const [cryptoProv, setCryptoProv] = useState<CryptoProviderId>(cryptoProvider);
  const [usProv, setUsProv] = useState<UsStockProviderId>(usStockProvider);
  const [finnKey, setFinnKey] = useState(finnhubApiKey);
  const [alpKey, setAlpKey] = useState(alpacaApiKey);
  const [alpSecret, setAlpSecret] = useState(alpacaApiSecret);
  const [alpFeed, setAlpFeed] = useState<AlpacaFeedId>(alpacaFeed);
  const [polyKey, setPolyKey] = useState(polygonApiKey);
  const [cnProv, setCnProv] = useState<'eastmoney' | 'custom_http'>(cnAShareProvider);
  const [bridgeUrl, setBridgeUrl] = useState(customBridgeUrl);
  const [bridgeStreamUrl, setBridgeStreamUrl] = useState(customBridgeStreamUrl);
  const [bridgeKey, setBridgeKey] = useState(customBridgeKey);
  const [showKey, setShowKey] = useState(false);

  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, DataSourceTestResult>>({});
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCryptoProv(cryptoProvider);
    setUsProv(usStockProvider);
    setFinnKey(finnhubApiKey);
    setAlpKey(alpacaApiKey);
    setAlpSecret(alpacaApiSecret);
    setAlpFeed(alpacaFeed);
    setPolyKey(polygonApiKey);
    setCnProv(cnAShareProvider);
    setBridgeUrl(customBridgeUrl);
    setBridgeStreamUrl(customBridgeStreamUrl);
    setBridgeKey(customBridgeKey);
    setTestResults({});
    setSavedNotice(false);
  }, [
    open,
    cryptoProvider,
    usStockProvider,
    finnhubApiKey,
    alpacaApiKey,
    alpacaApiSecret,
    alpacaFeed,
    polygonApiKey,
    cnAShareProvider,
    customBridgeUrl,
    customBridgeStreamUrl,
    customBridgeKey,
  ]);

  if (!open) return null;

  const runTest = async (
    slot: string,
    params: {
      market: MarketType;
      provider: ProviderId;
      symbol: string;
      apiKey?: string;
      apiSecret?: string;
      feed?: AlpacaFeedId;
      customBaseUrl?: string;
    },
  ) => {
    setTestingKey(slot);
    try {
      const r = await testMarketDataSource(params);
      setTestResults((prev) => ({ ...prev, [slot]: r }));
    } catch (e) {
      setTestResults((prev) => ({
        ...prev,
        [slot]: { ok: false, latencyMs: 0, provider: params.provider, error: (e as Error).message },
      }));
    } finally {
      setTestingKey(null);
    }
  };

  const handleSave = () => {
    setCryptoConfig(cryptoProv);
    setUsStockConfig({
      provider: usProv,
      finnhubApiKey: finnKey,
      alpacaApiKey: alpKey,
      alpacaApiSecret: alpSecret,
      alpacaFeed: alpFeed,
      polygonApiKey: polyKey,
    });
    setCnAShareConfig(cnProv, bridgeUrl, bridgeKey, bridgeStreamUrl);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1600);
  };

  const renderResult = (slot: string) => {
    const r = testResults[slot];
    if (!r) return null;
    return (
      <div
        data-testid={`ds-test-result-${slot}`}
        className={`mt-2 flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs ${
          r.ok
            ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
            : 'border-rose-500/40 bg-rose-950/40 text-rose-200'
        }`}
      >
        {r.ok ? (
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
        ) : (
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
        )}
        <div className="min-w-0 flex-1 break-words">
          {r.ok ? (
            <span>
              数据源可用 · 延迟 <strong>{r.latencyMs} ms</strong> · 最新价 {r.lastPrice}
              {r.barCount && r.barCount > 1 ? `（${r.barCount} 根日线）` : ''}
            </span>
          ) : (
            <span>
              测试失败（{r.latencyMs} ms）：{r.error}
            </span>
          )}
        </div>
      </div>
    );
  };

  const usTestParams = () => ({
    market: 'us_stock' as const,
    provider: usProv,
    symbol: 'AAPL',
    apiKey:
      usProv === 'finnhub'
        ? finnKey
        : usProv === 'alpaca'
          ? alpKey
          : usProv === 'polygon'
            ? polyKey
            : undefined,
    apiSecret: usProv === 'alpaca' ? alpSecret : undefined,
    feed: usProv === 'alpaca' ? alpFeed : undefined,
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="多市场 BYOD 数据源配置"
      data-testid="datasource-modal"
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-700/80 bg-[#121826] text-slate-200 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-indigo-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">多市场数据源配置（BYOD）</h2>
              <p className="text-xs text-slate-400">
                所有 REST 代理经本地 Next.js 转发；API Key 仅存于本机浏览器 localStorage。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            aria-label="关闭数据源设置"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* US Stocks */}
          <section className="rounded-lg border border-slate-800 bg-[#0e131f] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-100">美股数据源（US Stocks）</span>
              <button
                type="button"
                disabled={testingKey !== null}
                onClick={() => void runTest('us', usTestParams())}
                data-testid="test-ds-us"
                className="flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:border-sky-500/60 disabled:opacity-50"
              >
                {testingKey === 'us' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wifi className="h-3 w-3" />}
                测试数据源 (AAPL)
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setUsProv('eastmoney_us')}
                data-testid="ds-us-eastmoney_us"
                className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                  usProv === 'eastmoney_us'
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="font-semibold">东方财富美股</div>
                <div className="text-[10px] opacity-75">默认 · 免 Key 国内直连 · 约 0.5s 快照</div>
              </button>

              <button
                type="button"
                onClick={() => setUsProv('alpaca')}
                data-testid="ds-us-alpaca"
                className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                  usProv === 'alpaca'
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center gap-1 font-semibold">
                  Alpaca Markets <Zap className="h-3 w-3 text-emerald-400" />
                </div>
                <div className="text-[10px] opacity-75">免费 Key · 历史 + 实时 IEX WS</div>
              </button>

              <button
                type="button"
                onClick={() => setUsProv('polygon')}
                data-testid="ds-us-polygon"
                className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                  usProv === 'polygon'
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="font-semibold">Polygon.io</div>
                <div className="text-[10px] opacity-75">BYOD Key（全 9 周期原生）</div>
              </button>

              <button
                type="button"
                onClick={() => setUsProv('yahoo')}
                data-testid="ds-us-yahoo"
                className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                  usProv === 'yahoo'
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="font-semibold">Yahoo Finance</div>
                <div className="text-[10px] opacity-75">需代理备用（免 Key）</div>
              </button>
            </div>

            {usProv === 'alpaca' && (
              <div className="mt-3 space-y-2 rounded-md border border-slate-800/80 bg-slate-950/60 p-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-slate-300">Alpaca API Key ID</span>
                    <input
                      type="text"
                      value={alpKey}
                      onChange={(e) => setAlpKey(e.target.value)}
                      data-testid="alpaca-key-input"
                      placeholder="PK..."
                      className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-slate-300">行情 Feed（免费选 IEX）</span>
                    <select
                      value={alpFeed}
                      onChange={(e) => setAlpFeed(e.target.value as AlpacaFeedId)}
                      data-testid="alpaca-feed-select"
                      className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                    >
                      <option value="iex">iex（免费 Basic 计划推荐）</option>
                      <option value="sip">sip（付费全市场合并流）</option>
                    </select>
                  </label>
                </div>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-slate-300">Alpaca API Secret Key</span>
                  <div className="relative">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={alpSecret}
                      onChange={(e) => setAlpSecret(e.target.value)}
                      data-testid="alpaca-secret-input"
                      placeholder="填入 Alpaca Secret Key"
                      className="w-full rounded-md border border-slate-700 bg-slate-950 py-1.5 pr-8 pl-2.5 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400"
                    >
                      {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </label>
                <p className="text-[10px] text-slate-400">
                  支持全 9 周期原生历史 REST 与 <code className="text-emerald-300">wss://stream.data.alpaca.markets/v2/{alpFeed}</code> 实时逐笔流（自动适配 HTTPS_PROXY）。
                </p>
              </div>
            )}

            {usProv === 'polygon' && (
              <label className="mt-3 block">
                <span className="mb-1 block text-[11px] text-slate-300">Polygon.io API Key</span>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={polyKey}
                    onChange={(e) => setPolyKey(e.target.value)}
                    placeholder="填入 Polygon API Key"
                    className="w-full rounded-md border border-slate-700 bg-slate-950 py-1.5 pr-8 pl-3 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400"
                  >
                    {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </label>
            )}

            {usProv !== 'alpaca' && (
              <div className="mt-3 rounded-md border border-slate-800/70 bg-slate-950/40 p-2.5">
                <label className="block">
                  <span className="mb-1 flex items-center justify-between text-[11px] text-slate-300">
                    <span>可选：Finnhub 实时 WS Key（留空则自动走东方财富美股快速快照）</span>
                  </span>
                  <div className="relative">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={finnKey}
                      onChange={(e) => setFinnKey(e.target.value)}
                      data-testid="finnhub-key-input"
                      placeholder="可选：填入 Finnhub Token 升级为逐笔 WS"
                      className="w-full rounded-md border border-slate-700 bg-slate-950 py-1.5 pr-8 pl-2.5 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400"
                    >
                      {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </label>
              </div>
            )}
            {renderResult('us')}
          </section>

          {/* CN A-Shares */}
          <section className="rounded-lg border border-slate-800 bg-[#0e131f] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-100">A 股数据源（CN A-Shares · 默认前复权）</span>
              <button
                type="button"
                disabled={testingKey !== null}
                onClick={() =>
                  void runTest('cn', {
                    market: 'cn_a_share',
                    provider: cnProv,
                    symbol: '600519',
                    customBaseUrl: cnProv === 'custom_http' ? bridgeUrl : undefined,
                    apiKey: cnProv === 'custom_http' ? bridgeKey : undefined,
                  })
                }
                data-testid="test-ds-cn"
                className="flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:border-sky-500/60 disabled:opacity-50"
              >
                {testingKey === 'cn' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wifi className="h-3 w-3" />}
                测试数据源 (600519)
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCnProv('eastmoney')}
                data-testid="ds-cn-eastmoney"
                className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                  cnProv === 'eastmoney'
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="font-semibold">东方财富公开接口</div>
                <div className="text-[10px] opacity-75">免费零密钥 · 前复权</div>
              </button>
              <button
                type="button"
                onClick={() => setCnProv('custom_http')}
                data-testid="ds-cn-custom"
                className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                  cnProv === 'custom_http'
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="font-semibold">自定义 HTTP 桥接</div>
                <div className="text-[10px] opacity-75">AkShare / Tushare 本地服务</div>
              </button>
            </div>

            {cnProv === 'custom_http' && (
              <div className="mt-3 space-y-2.5">
                <label className="block">
                  <span className="mb-1 block text-[11px] text-slate-300">历史 K 线 Endpoint URL</span>
                  <input
                    type="url"
                    value={bridgeUrl}
                    onChange={(e) => setBridgeUrl(e.target.value)}
                    data-testid="custom-bridge-url-input"
                    placeholder="http://127.0.0.1:8000/klines"
                    className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-slate-300">
                    可选实时推流 SSE URL <span className="text-slate-500">（留空则 1s 轮询）</span>
                  </span>
                  <input
                    type="url"
                    value={bridgeStreamUrl}
                    onChange={(e) => setBridgeStreamUrl(e.target.value)}
                    data-testid="custom-bridge-stream-url-input"
                    placeholder="http://127.0.0.1:8000/stream"
                    className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-slate-300">可选鉴权 Token（Bearer）</span>
                  <input
                    type="password"
                    value={bridgeKey}
                    onChange={(e) => setBridgeKey(e.target.value)}
                    placeholder="留空则无鉴权头"
                    className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <p className="rounded bg-slate-950/90 p-2 font-mono text-[10px] leading-relaxed text-slate-400">
                  契约：GET {'{url}'}?symbol=600519&amp;interval=1d&amp;limit=500 → 返回 JSON 数组{' '}
                  {'[{ timestamp, open, high, low, close, volume }]'} 或 {'{ candles, displayName }'}
                </p>
              </div>
            )}
            {renderResult('cn')}
          </section>

          {/* Crypto Primary / Failover */}
          <section className="rounded-lg border border-slate-800 bg-[#0e131f] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-100">
                加密货币服务端 WS 推流（5s 自动故障转移）
              </span>
              <button
                type="button"
                disabled={testingKey !== null}
                onClick={() =>
                  void runTest('crypto', {
                    market: 'crypto',
                    provider: cryptoProv,
                    symbol: 'BTCUSDT',
                  })
                }
                data-testid="test-ds-crypto"
                className="flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:border-sky-500/60 disabled:opacity-50"
              >
                {testingKey === 'crypto' ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Wifi className="h-3 w-3" />
                )}
                测试数据源 (BTCUSDT)
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCryptoProv('binance')}
                data-testid="ds-crypto-binance"
                className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                  cryptoProv === 'binance'
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center gap-1 font-semibold">
                  Binance 主源 <Zap className="h-3 w-3 text-emerald-400" />
                </div>
                <div className="text-[10px] opacity-75">5s 异常自动切 OKX WS</div>
              </button>
              <button
                type="button"
                onClick={() => setCryptoProv('okx')}
                data-testid="ds-crypto-okx"
                className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                  cryptoProv === 'okx'
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center gap-1 font-semibold">
                  OKX 主源 <Zap className="h-3 w-3 text-emerald-400" />
                </div>
                <div className="text-[10px] opacity-75">BTC-USDT 映射 · 备源 Binance</div>
              </button>
            </div>
            {renderResult('crypto')}
          </section>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-800 px-5 py-3">
          {savedNotice && <span className="text-xs text-emerald-400">已保存并应用</span>}
          <button
            type="button"
            onClick={handleSave}
            data-testid="save-datasource-btn"
            className="rounded-md bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
          >
            保存配置
          </button>
        </div>
      </div>
    </div>
  );
}
