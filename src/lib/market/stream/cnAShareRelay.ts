import { mapAShareSecid } from '../catalog';
import { fetchEastmoneyPush2Json, openEastmoneyPush2Stream } from './eastmoneyPush2';
import { getMarketSession } from './sessions';
import type { UpstreamRelayContext, UpstreamRelayHandle } from './types';

const EM_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
  Accept: 'text/event-stream, application/json',
};

const EM_UT = 'fa5fd1943c7b386f172d6893dbfba10b';
const FALLBACK_POLL_INTERVAL_MS = 450;
const SSE_RETRY_INTERVAL_MS = 8_000;

export interface EastmoneyQuoteTick {
  price: number;
  dayVolume?: number;
  priceChangePercent?: number;
  decimals?: number;
}

/**
 * Parse Eastmoney push2 live frame (`f43`=price*10^f59, `f47`=dayVolume, `f59`=decimals, `f170`=changePct*100).
 * Some SSE frames send partial diffs (only changed fields, omitting `f59`); pass `fallbackDecimals`
 * cached from earlier frames so US stocks (`f59=3`) never accidentally fall back to `/ 100`.
 */
export function parseEastmoneyPushData(raw: unknown, fallbackDecimals = 2): EastmoneyQuoteTick | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = (raw as { data?: Record<string, unknown> }).data;
  if (!data || typeof data !== 'object') return null;
  const f43 = Number(data.f43);
  if (!Number.isFinite(f43) || f43 <= 0) return null;

  const rawDec = data.f59 !== undefined && data.f59 !== null && data.f59 !== '' ? Number(data.f59) : Number.NaN;
  const decimals = Number.isFinite(rawDec) && rawDec >= 0 && rawDec <= 6 ? rawDec : fallbackDecimals;
  const scale = 10 ** decimals;
  const price = Number((f43 / scale).toFixed(4));
  const f47 = Number(data.f47);
  const f170 = Number(data.f170);

  return {
    price,
    decimals,
    ...(Number.isFinite(f47) && f47 >= 0 ? { dayVolume: f47 } : {}),
    ...(Number.isFinite(f170) ? { priceChangePercent: Number((f170 / 100).toFixed(2)) } : {}),
  };
}

/**
 * Server-side A-Share real-time relay:
 * - Outside CN trading hours (Mon-Fri 09:15–11:30, 13:00–15:00 Asia/Shanghai): emits `market_closed` & pauses polling.
 * - During trading hours: relays Eastmoney live SSE through the healthy push2 mirror,
 *   emitting `volumeMode: 'day_cumulative'`; on SSE drop/block, degrades to ~0.7s
 *   single-quote snapshot polling (also mirror-aware) with Tencent fallback.
 */
export function startCnAShareRelay({ params, signal, emit }: UpstreamRelayContext): UpstreamRelayHandle {
  const sym = params.symbol.trim();
  let secid: string;
  try {
    secid = mapAShareSecid(sym).secid;
  } catch {
    emit({ type: 'status', state: 'market_closed', provider: 'eastmoney', message: `无效 A 股代码 ${sym}` });
    return { close: () => {} };
  }

  let closed = false;
  let sseAbort: AbortController | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let retrySseTimer: ReturnType<typeof setTimeout> | null = null;
  let sessionTimer: ReturnType<typeof setInterval> | null = null;
  let lastPrice = 0;
  let lastDayVol: number | undefined;
  let pollRunning = false;

  const stopSse = () => {
    sseAbort?.abort();
    sseAbort = null;
  };

  const stopPolling = () => {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  };

  const emitQuote = (q: EastmoneyQuoteTick) => {
    lastPrice = q.price;
    if (q.dayVolume !== undefined) lastDayVol = q.dayVolume;
    emit({
      type: 'tick',
      market: 'cn_a_share',
      symbol: sym,
      price: q.price,
      timestamp: Date.now(),
      volume: q.dayVolume ?? lastDayVol,
      volumeMode: 'day_cumulative',
      ...(q.priceChangePercent !== undefined ? { priceChangePercent: q.priceChangePercent } : {}),
    });
  };

  const pollSnapshotOnce = async () => {
    if (closed || pollRunning) return;
    pollRunning = true;
    try {
      const path =
        `/api/qt/stock/get?fields=f43,f47,f59,f170&secid=${encodeURIComponent(secid)}` +
        `&ut=${EM_UT}&invt=2`;
      try {
        const result = await fetchEastmoneyPush2Json(path, {
          signal,
          headers: EM_HEADERS,
          timeoutMs: 550,
          totalTimeoutMs: 2200,
        });
        if (result && !closed && pollTimer) {
          const q = parseEastmoneyPushData(result.data);
          if (q) {
            emitQuote(q);
            return;
          }
        }
      } catch {
        /* fall back to Tencent Finance snapshot below */
      }
      if (closed || signal.aborted) return;
      try {
        const mapped = mapAShareSecid(sym);
        const qqSym = `${mapped.exchange.toLowerCase()}${mapped.secid.split('.')[1]!}`;
        const qqRes = await fetch(
          `https://ifzq.gtimg.cn/appstock/app/kline/mkline?param=${encodeURIComponent(qqSym)},m15,,1`,
          {
            headers: { 'User-Agent': EM_HEADERS['User-Agent'] },
            cache: 'no-store',
            signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
          },
        );
        if (!qqRes.ok || closed || !pollTimer) return;
        const body = (await qqRes.json()) as {
          data?: Record<string, { qt?: Record<string, string[]> }>;
        };
        const qt = body.data?.[qqSym]?.qt?.[qqSym];
        const price = qt?.[3] ? Number(qt[3]) : Number.NaN;
        const dayVol = qt?.[6] ? Number(qt[6]) : undefined;
        const pct = qt?.[32] ? Number(qt[32]) : undefined;
        if (Number.isFinite(price) && price > 0) {
          emitQuote({
            price,
            ...(dayVol !== undefined && Number.isFinite(dayVol) && dayVol >= 0 ? { dayVolume: dayVol } : {}),
            ...(pct !== undefined && Number.isFinite(pct) ? { priceChangePercent: pct } : {}),
          });
        }
      } catch {
        /* keep polling */
      }
    } finally {
      pollRunning = false;
    }
  };

  const startFallbackPoll = () => {
    if (pollTimer || closed) return;
    emit({
      type: 'status',
      state: 'fallback_poll',
      provider: 'eastmoney',
      message: 'A 股盘中约 0.45s 快照',
    });
    void pollSnapshotOnce();
    pollTimer = setInterval(() => void pollSnapshotOnce(), FALLBACK_POLL_INTERVAL_MS);
  };

  const connectEastmoneySse = async () => {
    if (closed) return;
    stopSse();
    const ac = new AbortController();
    sseAbort = ac;

    const path =
      `/api/qt/stock/sse?fields=f43,f47,f59,f170&secid=${encodeURIComponent(secid)}` +
      `&ut=${EM_UT}&invt=2`;
    const streamSignal = AbortSignal.any([signal, ac.signal]);

    try {
      let res: Response;
      if (params.upstreamOverrideUrl) {
        res = await fetch(params.upstreamOverrideUrl, {
          headers: EM_HEADERS,
          cache: 'no-store',
          signal: streamSignal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`Eastmoney SSE HTTP ${res.status}`);
        }
      } else {
        const opened = await openEastmoneyPush2Stream(path, {
          signal: streamSignal,
          headers: EM_HEADERS,
          connectTimeoutMs: 2500,
        });
        if (!opened) throw new Error('Eastmoney SSE unreachable on all mirrors');
        res = opened.res;
      }
      stopPolling();
      emit({ type: 'status', state: 'connected', provider: 'eastmoney_sse' });

      if (!res.body) throw new Error('Eastmoney SSE response has no body');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      while (!closed && !ac.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          try {
            const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
            if (params.upstreamOverrideUrl && parsed.type === 'tick') {
              emit(parsed as unknown as Parameters<typeof emit>[0]);
              continue;
            }
            const q = parseEastmoneyPushData(parsed);
            if (q) {
              emitQuote(q);
            } else if (parsed.data && typeof parsed.data === 'object' && lastPrice > 0) {
              // Partial diff containing only f47 volume change
              const f47 = Number((parsed.data as Record<string, unknown>).f47);
              if (Number.isFinite(f47) && f47 >= 0) {
                emitQuote({ price: lastPrice, dayVolume: f47 });
              }
            }
          } catch {
            /* ignore malformed SSE frame */
          }
        }
      }
    } catch {
      /* fall through to fast snapshot fallback */
    } finally {
      if (!closed && !ac.signal.aborted) {
        startFallbackPoll();
        if (retrySseTimer) clearTimeout(retrySseTimer);
        retrySseTimer = setTimeout(() => {
          retrySseTimer = null;
          if (!closed && (getMarketSession('cn_a_share') === 'open' || params.upstreamOverrideUrl)) {
            void connectEastmoneySse();
          }
        }, SSE_RETRY_INTERVAL_MS);
      }
    }
  };

  const evaluateSession = () => {
    if (closed) return;
    const isOpen = Boolean(params.upstreamOverrideUrl) || getMarketSession('cn_a_share') === 'open';
    if (!isOpen) {
      stopSse();
      stopPolling();
      if (retrySseTimer) clearTimeout(retrySseTimer);
      retrySseTimer = null;
      emit({
        type: 'status',
        state: 'market_closed',
        provider: 'eastmoney',
        message: 'A 股休市（交易时段 09:15–11:30 / 13:00–15:00 自动推流）',
      });
      return;
    }

    if (!sseAbort && !pollTimer) {
      if (!params.upstreamOverrideUrl) startFallbackPoll();
      void connectEastmoneySse();
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    stopSse();
    stopPolling();
    if (retrySseTimer) clearTimeout(retrySseTimer);
    retrySseTimer = null;
    if (sessionTimer) clearInterval(sessionTimer);
    sessionTimer = null;
  };

  signal.addEventListener('abort', close, { once: true });
  evaluateSession();
  sessionTimer = setInterval(evaluateSession, 30_000);

  return { close };
}
