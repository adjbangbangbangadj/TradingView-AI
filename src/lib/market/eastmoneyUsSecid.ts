import { MarketProviderError } from './adapter';
import { normalizeSymbolForMarket } from './catalog';
import { fetchWithRetry } from './fetchWithRetry';

export type EastmoneyUsMarketPrefix = '105' | '106' | '107';

export interface EastmoneyUsSecidResult {
  symbol: string;
  emCode: string;
  marketPrefix: EastmoneyUsMarketPrefix;
  secid: string;
  displayName?: string;
}

const EM_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
  Connection: 'close',
};

const SEARCH_TOKEN = 'D43BF722C8E33BDC906FB84D85E326E8';
const CACHE_TTL_MS = 24 * 60 * 60_000;
const MAX_CACHE_ENTRIES = 500;

/**
 * Built-in fast lookup table for high-frequency US equities & ETFs:
 * - 105: NASDAQ
 * - 106: NYSE
 * - 107: AMEX / US ETFs
 */
const BUILTIN_US_SECID: Record<string, { prefix: EastmoneyUsMarketPrefix; emCode?: string; name?: string }> = {
  // 105: NASDAQ
  AAPL: { prefix: '105', name: '苹果' },
  NVDA: { prefix: '105', name: '英伟达' },
  MSFT: { prefix: '105', name: '微软' },
  AMZN: { prefix: '105', name: '亚马逊' },
  GOOGL: { prefix: '105', name: '谷歌-A' },
  GOOG: { prefix: '105', name: '谷歌-C' },
  META: { prefix: '105', name: 'Meta Platforms' },
  TSLA: { prefix: '105', name: '特斯拉' },
  AVGO: { prefix: '105', name: '博通' },
  AMD: { prefix: '105', name: 'AMD' },
  NFLX: { prefix: '105', name: '奈飞' },
  INTC: { prefix: '105', name: '英特尔' },
  COST: { prefix: '105', name: '好市多' },
  QCOM: { prefix: '105', name: '高通' },
  MU: { prefix: '105', name: '美光科技' },
  ASML: { prefix: '105', name: '阿斯麦' },
  ARM: { prefix: '105', name: 'Arm Holdings' },
  PDD: { prefix: '105', name: '拼多多' },
  JD: { prefix: '105', name: '京东' },
  BIDU: { prefix: '105', name: '百度' },
  COIN: { prefix: '105', name: 'Coinbase' },
  MSTR: { prefix: '105', name: 'MicroStrategy' },
  PLTR: { prefix: '105', name: 'Palantir' },
  CRWD: { prefix: '105', name: 'CrowdStrike' },
  PYPL: { prefix: '105', name: 'PayPal' },
  ADBE: { prefix: '105', name: 'Adobe' },
  CSCO: { prefix: '105', name: '思科' },
  PEP: { prefix: '105', name: '百事可乐' },
  QQQ: { prefix: '105', name: '纳指100ETF-Invesco' },
  TQQQ: { prefix: '105', name: '三倍做多纳指ETF' },
  SQQQ: { prefix: '105', name: '三倍做空纳指ETF' },
  TLT: { prefix: '105', name: '20+年期美债ETF' },

  // 106: NYSE
  TSM: { prefix: '106', name: '台积电' },
  'BRK.B': { prefix: '106', emCode: 'BRK_B', name: '伯克希尔哈撒韦-B' },
  'BRK.A': { prefix: '106', emCode: 'BRK_A', name: '伯克希尔哈撒韦-A' },
  BABA: { prefix: '106', name: '阿里巴巴' },
  JPM: { prefix: '106', name: '摩根大通' },
  V: { prefix: '106', name: 'Visa' },
  MA: { prefix: '106', name: '万事达' },
  UNH: { prefix: '106', name: '联合健康' },
  WMT: { prefix: '106', name: '沃尔玛' },
  XOM: { prefix: '106', name: '埃克森美孚' },
  CVX: { prefix: '106', name: '雪佛龙' },
  KO: { prefix: '106', name: '可口可乐' },
  DIS: { prefix: '106', name: '迪士尼' },
  BA: { prefix: '106', name: '波音' },
  ORCL: { prefix: '106', name: '甲骨文' },
  CRM: { prefix: '106', name: '赛富时' },
  LLY: { prefix: '106', name: '礼来' },
  JNJ: { prefix: '106', name: '强生' },
  PG: { prefix: '106', name: '宝洁' },
  GS: { prefix: '106', name: '高盛' },
  MS: { prefix: '106', name: '摩根士丹利' },
  BAC: { prefix: '106', name: '美国银行' },
  NIO: { prefix: '106', name: '蔚来' },
  XPEV: { prefix: '106', name: '小鹏汽车' },
  UBER: { prefix: '106', name: '优步' },
  SHOP: { prefix: '106', name: 'Shopify' },

  // 107: AMEX / ETFs
  SPY: { prefix: '107', name: '标普500ETF-SPDR' },
  IVV: { prefix: '107', name: '标普500ETF-iShares' },
  VOO: { prefix: '107', name: '标普500ETF-Vanguard' },
  IWM: { prefix: '107', name: '罗素2000ETF' },
  DIA: { prefix: '107', name: '道琼斯ETF-SPDR' },
  GLD: { prefix: '107', name: '黄金ETF-SPDR' },
  SLV: { prefix: '107', name: '白银ETF-iShares' },
  SOXL: { prefix: '107', name: '三倍做多半导体ETF' },
  SOXS: { prefix: '107', name: '三倍做空半导体ETF' },
  ARKK: { prefix: '107', name: 'ARK创新ETF' },
  USO: { prefix: '107', name: '美国原油ETF' },
  KWEB: { prefix: '107', name: '中概互联网ETF' },
};

interface CacheEntry {
  value: EastmoneyUsSecidResult;
  expiresAt: number;
}

const secidCache = new Map<string, CacheEntry>();

export function clearEastmoneyUsSecidCache(): void {
  secidCache.clear();
}

export function getEastmoneyUsSecidCacheSize(): number {
  return secidCache.size;
}

function setCached(symbol: string, value: EastmoneyUsSecidResult): void {
  if (secidCache.size >= MAX_CACHE_ENTRIES && !secidCache.has(symbol)) {
    const oldestKey = secidCache.keys().next().value;
    if (oldestKey) secidCache.delete(oldestKey);
  }
  secidCache.set(symbol, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function getCached(symbol: string): EastmoneyUsSecidResult | null {
  const entry = secidCache.get(symbol);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    secidCache.delete(symbol);
    return null;
  }
  return entry.value;
}

/**
 * Eastmoney represents dot-class US symbols like `BRK.B` as `BRK_B`.
 */
export function toEastmoneyUsCode(symbol: string): string {
  return symbol.trim().toUpperCase().replace(/\./g, '_');
}

interface SearchApiResponse {
  QuotationCodeTable?: {
    Data?: Array<{
      Code?: string;
      Name?: string;
      Classify?: string;
      MktNum?: string;
      QuoteID?: string;
    }> | null;
  };
}

function isUsPrefix(v: string | undefined): v is EastmoneyUsMarketPrefix {
  return v === '105' || v === '106' || v === '107';
}

async function queryEastmoneySuggest(
  symbol: string,
  emCode: string,
  signal?: AbortSignal,
): Promise<EastmoneyUsSecidResult | null> {
  const url =
    `https://searchapi.eastmoney.com/api/suggest/get?input=${encodeURIComponent(emCode)}` +
    `&type=14&token=${SEARCH_TOKEN}&count=10`;
  try {
    const res = await fetchWithRetry(url, { headers: EM_HEADERS }, { attempts: 2, timeoutMs: 4500, signal });
    if (!res.ok) return null;
    const json = (await res.json()) as SearchApiResponse;
    const list = json.QuotationCodeTable?.Data;
    if (!Array.isArray(list)) return null;

    const match = list.find(
      (item) =>
        item.Classify === 'UsStock' &&
        isUsPrefix(item.MktNum) &&
        typeof item.Code === 'string' &&
        item.Code.toUpperCase() === emCode,
    );
    if (!match || !isUsPrefix(match.MktNum)) return null;

    return {
      symbol,
      emCode,
      marketPrefix: match.MktNum,
      secid: `${match.MktNum}.${emCode}`,
      displayName: match.Name?.trim() || undefined,
    };
  } catch {
    return null;
  }
}

async function probePrefixes(
  symbol: string,
  emCode: string,
  signal?: AbortSignal,
): Promise<EastmoneyUsSecidResult | null> {
  const prefixes: EastmoneyUsMarketPrefix[] = ['105', '106', '107'];
  for (const prefix of prefixes) {
    if (signal?.aborted) return null;
    const secid = `${prefix}.${emCode}`;
    const url =
      `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${encodeURIComponent(secid)}` +
      `&klt=101&fqt=1&lmt=1&end=20500101&fields1=f1,f2,f3&fields2=f51,f52`;
    try {
      const res = await fetchWithRetry(url, { headers: EM_HEADERS }, { attempts: 2, timeoutMs: 4000, signal });
      if (!res.ok) continue;
      const json = (await res.json()) as { data?: { name?: string; klines?: string[] } | null };
      if (json.data && Array.isArray(json.data.klines) && json.data.klines.length > 0) {
        return {
          symbol,
          emCode,
          marketPrefix: prefix,
          secid,
          displayName: json.data.name?.trim() || undefined,
        };
      }
    } catch {
      /* try next prefix */
    }
  }
  return null;
}

/**
 * Resolve a US stock/ETF symbol (e.g. AAPL, TSM, SPY, BRK.B) to its Eastmoney `secid` (`105.`/`106.`/`107.`):
 * 1. Built-in high-frequency fast table
 * 2. Bounded in-memory TTL cache
 * 3. Eastmoney suggest API (`searchapi.eastmoney.com`)
 * 4. Ordered `105.` -> `106.` -> `107.` fallback probe
 */
export async function resolveEastmoneyUsSecid(
  rawSymbol: string,
  signal?: AbortSignal,
): Promise<EastmoneyUsSecidResult> {
  const symbol = normalizeSymbolForMarket('us_stock', rawSymbol);
  if (!symbol) {
    throw new MarketProviderError('INVALID_SYMBOL', `无效美股代码：${rawSymbol}`, 'eastmoney_us', 400);
  }

  const builtin = BUILTIN_US_SECID[symbol];
  if (builtin) {
    const emCode = builtin.emCode ?? toEastmoneyUsCode(symbol);
    return {
      symbol,
      emCode,
      marketPrefix: builtin.prefix,
      secid: `${builtin.prefix}.${emCode}`,
      displayName: builtin.name,
    };
  }

  const cached = getCached(symbol);
  if (cached) return cached;

  const emCode = toEastmoneyUsCode(symbol);
  const fromSearch = await queryEastmoneySuggest(symbol, emCode, signal);
  if (fromSearch) {
    setCached(symbol, fromSearch);
    return fromSearch;
  }

  const fromProbe = await probePrefixes(symbol, emCode, signal);
  if (fromProbe) {
    setCached(symbol, fromProbe);
    return fromProbe;
  }

  throw new MarketProviderError(
    'INVALID_SYMBOL',
    `东方财富美股未找到代码 "${symbol}"，请核对美股代码（如 AAPL、TSM、SPY、BRK.B）`,
    'eastmoney_us',
    404,
  );
}
