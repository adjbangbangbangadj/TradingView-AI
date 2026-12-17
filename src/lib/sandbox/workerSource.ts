/**
 * Self-contained Web Worker source executed via Blob URL in browsers
 * (and via Node worker_threads with a tiny self/postMessage shim in Vitest).
 *
 * Security model (defense in depth):
 * 1. Runs off main thread — zero access to DOM or window.localStorage (BYOK keys).
 * 2. Permanently neutralizes network/storage/messaging globals on Worker global scope at boot.
 * 3. Rejects prototype/constructor/eval/import() escape patterns statically before compilation.
 * 4. Executes user code in strict mode with shadowed undefined globals.
 * 5. Enforced 2000ms hard timeout + worker.terminate() from the host client.
 */
export const SANDBOX_WORKER_SOURCE = `
(function () {
  'use strict';

  var _root = typeof self !== 'undefined' ? self : globalThis;
  var _postMessage = _root.postMessage.bind(_root);
  var _Function = Function;
  var _now = typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? function () { return performance.now(); }
    : function () { return Date.now(); };

  var FORBIDDEN_PATTERNS = [
    /\\bimport\\s*\\(/,
    /\\bconstructor\\b/,
    /\\b__proto__\\b/,
    /\\bFunction\\s*\\(/,
    /\\beval\\s*\\(/
  ];

  // Pure deterministic technical indicator helpers mirroring src/lib/indicators/core.ts & src/lib/sandbox/helpers.ts
  function sma(values, period) {
    if (!Number.isInteger(period) || period <= 0) throw new Error('sma: period must be a positive integer');
    var out = new Array(values.length).fill(null);
    var sum = 0;
    for (var i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  function ema(values, period) {
    if (!Number.isInteger(period) || period <= 0) throw new Error('ema: period must be a positive integer');
    var out = new Array(values.length).fill(null);
    if (values.length < period) return out;
    var k = 2 / (period + 1);
    var sum = 0;
    for (var i = 0; i < period; i++) sum += values[i];
    var prev = sum / period;
    out[period - 1] = prev;
    for (var j = period; j < values.length; j++) {
      prev = values[j] * k + prev * (1 - k);
      out[j] = prev;
    }
    return out;
  }

  function rsi(closes, period) {
    var p = period === undefined ? 14 : period;
    if (!Number.isInteger(p) || p <= 0) throw new Error('rsi: period must be a positive integer');
    var out = new Array(closes.length).fill(null);
    if (closes.length <= p) return out;
    var gain = 0;
    var loss = 0;
    for (var i = 1; i <= p; i++) {
      var d = closes[i] - closes[i - 1];
      if (d >= 0) gain += d;
      else loss -= d;
    }
    var avgGain = gain / p;
    var avgLoss = loss / p;
    var calc = function () {
      return avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
    };
    out[p] = calc();
    for (var j = p + 1; j < closes.length; j++) {
      var diff = closes[j] - closes[j - 1];
      avgGain = (avgGain * (p - 1) + Math.max(diff, 0)) / p;
      avgLoss = (avgLoss * (p - 1) + Math.max(-diff, 0)) / p;
      out[j] = calc();
    }
    return out;
  }

  function atr(candles, period) {
    var p = period === undefined ? 14 : period;
    if (!Number.isInteger(p) || p <= 0) throw new Error('atr: period must be a positive integer');
    var out = new Array(candles.length).fill(null);
    if (candles.length < p) return out;
    var tr = new Array(candles.length);
    for (var i = 0; i < candles.length; i++) {
      var c = candles[i];
      if (i === 0) tr[i] = c.high - c.low;
      else {
        var pc = candles[i - 1].close;
        tr[i] = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
      }
    }
    var sum = 0;
    for (var k = 0; k < p; k++) sum += tr[k];
    var prev = sum / p;
    out[p - 1] = prev;
    for (var j = p; j < candles.length; j++) {
      prev = (prev * (p - 1) + tr[j]) / p;
      out[j] = prev;
    }
    return out;
  }

  function highest(values, period) {
    if (!Number.isInteger(period) || period <= 0) throw new Error('highest: period must be a positive integer');
    var out = new Array(values.length).fill(null);
    for (var i = period - 1; i < values.length; i++) {
      var max = -Infinity;
      for (var j = i - period + 1; j <= i; j++) {
        if (values[j] > max) max = values[j];
      }
      out[i] = Number.isFinite(max) ? max : null;
    }
    return out;
  }

  function lowest(values, period) {
    if (!Number.isInteger(period) || period <= 0) throw new Error('lowest: period must be a positive integer');
    var out = new Array(values.length).fill(null);
    for (var i = period - 1; i < values.length; i++) {
      var min = Infinity;
      for (var j = i - period + 1; j <= i; j++) {
        if (values[j] < min) min = values[j];
      }
      out[i] = Number.isFinite(min) ? min : null;
    }
    return out;
  }

  function stdev(values, period) {
    if (!Number.isInteger(period) || period <= 0) throw new Error('stdev: period must be a positive integer');
    var out = new Array(values.length).fill(null);
    var means = sma(values, period);
    for (var i = period - 1; i < values.length; i++) {
      var mean = means[i];
      if (mean === null || mean === undefined) continue;
      var sumSq = 0;
      for (var j = i - period + 1; j <= i; j++) {
        var d = values[j] - mean;
        sumSq += d * d;
      }
      out[i] = Math.sqrt(sumSq / period);
    }
    return out;
  }

  function crossOver(a, b) {
    var len = Math.min(a.length, b.length);
    var out = new Array(len).fill(false);
    for (var i = 1; i < len; i++) {
      if (typeof a[i - 1] === 'number' && typeof b[i - 1] === 'number' && typeof a[i] === 'number' && typeof b[i] === 'number') {
        out[i] = a[i - 1] <= b[i - 1] && a[i] > b[i];
      }
    }
    return out;
  }

  function crossUnder(a, b) {
    var len = Math.min(a.length, b.length);
    var out = new Array(len).fill(false);
    for (var i = 1; i < len; i++) {
      if (typeof a[i - 1] === 'number' && typeof b[i - 1] === 'number' && typeof a[i] === 'number' && typeof b[i] === 'number') {
        out[i] = a[i - 1] >= b[i - 1] && a[i] < b[i];
      }
    }
    return out;
  }

  var HELPERS = Object.freeze({
    sma: sma,
    ema: ema,
    rsi: rsi,
    atr: atr,
    highest: highest,
    lowest: lowest,
    stdev: stdev,
    crossOver: crossOver,
    crossUnder: crossUnder
  });

  function compileUserCode(code) {
    if (typeof code !== 'string' || code.trim().length === 0) {
      throw new Error('脚本代码不能为空');
    }
    if (code.length > 12000) {
      throw new Error('脚本代码超出长度限制 (12000 chars)');
    }
    for (var i = 0; i < FORBIDDEN_PATTERNS.length; i++) {
      if (FORBIDDEN_PATTERNS[i].test(code)) {
        throw new Error('安全沙箱拒绝执行受限关键字（禁止 import() / constructor / __proto__ / eval / Function）');
      }
    }
    return _Function(
      'candles',
      'helpers',
      'fetch',
      'XMLHttpRequest',
      'WebSocket',
      'EventSource',
      'importScripts',
      'indexedDB',
      'caches',
      'navigator',
      'self',
      'globalThis',
      'postMessage',
      'location',
      'Worker',
      'SharedWorker',
      'BroadcastChannel',
      'Function',
      'localStorage',
      'sessionStorage',
      '"use strict";\\n' + code
    );
  }

  function freezeCandles(candles) {
    var copy = new Array(candles.length);
    for (var i = 0; i < candles.length; i++) {
      var c = candles[i];
      copy[i] = Object.freeze({
        timestamp: Number(c.timestamp),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        volume: Number(c.volume || 0)
      });
    }
    return Object.freeze(copy);
  }

  function handleMessage(ev) {
    var msg = ev && ev.data ? ev.data : ev;
    if (!msg || typeof msg !== 'object') return;
    var reqId = msg.reqId;
    var mode = msg.mode;
    var start = _now();

    try {
      var candles = Array.isArray(msg.candles) ? msg.candles : [];
      if (candles.length === 0) {
        throw new Error('K 线数据为空，无法运行脚本');
      }
      var fn = compileUserCode(msg.code);
      var frozenCandles = freezeCandles(candles);
      var rawResult = fn.call(undefined, frozenCandles, HELPERS);

      if (!Array.isArray(rawResult)) {
        throw new Error('脚本必须返回数组（长度需等于 candles.length）');
      }
      if (rawResult.length !== candles.length) {
        throw new Error('脚本返回数组长度 (' + rawResult.length + ') 与 K 线数量 (' + candles.length + ') 不一致');
      }

      if (mode === 'indicator') {
        var keys = Array.isArray(msg.figureKeys) ? msg.figureKeys : [];
        if (keys.length === 0) {
          throw new Error('自定义指标至少需要定义一个 figure key');
        }
        var seriesByTs = Object.create(null);
        var validBars = 0;
        var latest = Object.create(null);
        for (var k0 = 0; k0 < keys.length; k0++) latest[keys[k0]] = null;

        for (var i = 0; i < candles.length; i++) {
          var row = rawResult[i];
          var point = Object.create(null);
          var hasFinite = false;
          if (row && typeof row === 'object') {
            for (var k = 0; k < keys.length; k++) {
              var key = keys[k];
              var val = row[key];
              if (typeof val === 'number' && Number.isFinite(val)) {
                point[key] = val;
                hasFinite = true;
              } else {
                point[key] = null;
              }
            }
          } else {
            for (var k2 = 0; k2 < keys.length; k2++) point[keys[k2]] = null;
          }
          if (hasFinite) validBars++;
          seriesByTs[candles[i].timestamp] = point;
          if (i === candles.length - 1) {
            for (var k3 = 0; k3 < keys.length; k3++) latest[keys[k3]] = point[keys[k3]];
          }
        }

        if (validBars === 0) {
          throw new Error('指标脚本未产生任何有效数值（请检查返回对象的 key 是否与 figures 匹配）');
        }

        _postMessage({
          reqId: reqId,
          ok: true,
          seriesByTs: seriesByTs,
          validBars: validBars,
          latest: latest,
          durationMs: Math.round(_now() - start)
        });
        return;
      }

      if (mode === 'strategy') {
        var signals = new Array(candles.length);
        for (var s = 0; s < rawResult.length; s++) {
          var item = rawResult[s];
          var norm = typeof item === 'string' ? item.trim().toUpperCase() : 'HOLD';
          if (norm !== 'BUY' && norm !== 'SELL' && norm !== 'HOLD') {
            throw new Error('第 ' + s + ' 根 K 线信号非法 "' + String(item) + '"（仅允许 BUY / SELL / HOLD）');
          }
          signals[s] = norm;
        }
        _postMessage({
          reqId: reqId,
          ok: true,
          signals: signals,
          durationMs: Math.round(_now() - start)
        });
        return;
      }

      throw new Error('未知沙箱执行模式: ' + String(mode));
    } catch (err) {
      var message = err && err.message ? String(err.message) : String(err);
      _postMessage({
        reqId: reqId,
        ok: false,
        error: message,
        durationMs: Math.round(_now() - start)
      });
    }
  }

  _root.onmessage = handleMessage;

  // Permanently strip network, storage, and worker-escape globals on Worker global scope
  var BLOCKED_GLOBALS = [
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'EventSource',
    'importScripts',
    'indexedDB',
    'caches',
    'navigator',
    'BroadcastChannel',
    'Worker',
    'SharedWorker',
    'Notification',
    'FileReaderSync',
    'postMessage',
    'close',
    'open',
    'localStorage',
    'sessionStorage'
  ];

  for (var b = 0; b < BLOCKED_GLOBALS.length; b++) {
    var prop = BLOCKED_GLOBALS[b];
    try {
      Object.defineProperty(_root, prop, {
        value: undefined,
        writable: false,
        configurable: false
      });
    } catch (_) {
      try {
        _root[prop] = undefined;
      } catch (__) {
        // Non-writable host property; still shadowed as undefined in user function scope.
      }
    }
  }
})();
`;
