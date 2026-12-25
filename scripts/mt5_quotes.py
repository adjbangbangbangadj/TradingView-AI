"""Private line-delimited JSON pipe to the local, logged-in MT5. Quotes only."""
import json
import math
import os
import re
import sys
import time
from pathlib import Path

# Use the project's isolated wheels, even when using the base python.exe.
deps = Path(__file__).resolve().parents[1] / ".venv-mt5/Lib/site-packages"
if Path(sys.executable).parent.name != "mt5-runtime" and deps.is_dir():
    sys.path.insert(0, str(deps))
import MetaTrader5 as mt

PERIODS = {k: getattr(mt, "TIMEFRAME_" + k[-1].upper() + k[:-1])
           for k in ("1m", "2m", "3m", "5m", "15m", "30m", "1h", "4h", "1d")}
# Let the MT5 API locate the terminal, including broker-specific installations.
terminal = os.getenv("MT5_TERMINAL")
offset = None


LIVE_REFERENCE_SYMBOLS = ("BTCUSD.c", "BTCUSD", "ETHUSD.c", "ETHUSD", "EURUSD", "USDJPY")


def _probe_reference_ticks(primary_tick):
    seen = []
    if primary_tick:
        seen.append(primary_tick)
    for sym in LIVE_REFERENCE_SYMBOLS:
        q = mt.symbol_info_tick(sym)
        if q and getattr(q, "time_msc", 0):
            seen.append(q)
    return seen


def clock_offset(tick):
    # Some brokers encode server wall time as epoch seconds. Calibrate once
    # from a live quote (within 5 minutes of wall clock, unambiguously 1h-quantized),
    # never from an old weekend/holiday candle.
    global offset
    if offset is not None:
        return offset
    if "MT5_OFFSET_MINUTES" in os.environ:
        offset = int(os.environ["MT5_OFFSET_MINUTES"]) * 60
        return offset
    now = time.time()
    candidates = _probe_reference_ticks(tick)
    for quote in candidates:
        delta = quote.time_msc / 1000 - now
        nearest = round(delta / 3600) * 3600
        if abs(nearest) <= 14 * 3600 and -300 <= delta - nearest <= 15:
            offset = nearest
            return offset
    # Fallback: scan visible Market Watch symbols in case broker uses custom 24/7 crypto suffix
    for s in (mt.symbols_get() or ())[:40]:
        if not getattr(s, "visible", False):
            continue
        q = mt.symbol_info_tick(s.name)
        if not q or not getattr(q, "time_msc", 0):
            continue
        delta = q.time_msc / 1000 - now
        nearest = round(delta / 3600) * 3600
        if abs(nearest) <= 14 * 3600 and -300 <= delta - nearest <= 15:
            offset = nearest
            return offset
    raise ValueError("clock")


def is_terminal_receiving_live_quotes(shift):
    now_ms = time.time() * 1000
    for sym in ("BTCUSD.c", "BTCUSD", "ETHUSD.c", "ETHUSD"):
        q = mt.symbol_info_tick(sym)
        if q and getattr(q, "time_msc", 0):
            adjusted = int(q.time_msc) - shift * 1000
            if -5000 <= now_ms - adjusted <= 120_000:
                return True
    return False


def read_quotes(req):
    global offset
    name = req["symbol"]
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,20}", name):
        raise ValueError("symbol")
    period = PERIODS[req["timeframe"]]
    count = max(1, min(int(req["limit"]), 1500))
    info = mt.terminal_info()
    if not info:
        offset = None
        args = (terminal,) if terminal else ()
        if not mt.initialize(*args, timeout=5000):
            raise ValueError("offline")
        info = mt.terminal_info()
    if not info or not info.connected:
        offset = None
        raise ValueError("offline")
    spec = mt.symbol_info(name)
    if not spec or (not spec.visible and not mt.symbol_select(name, True)):
        raise ValueError("symbol")
    tick = mt.symbol_info_tick(name)
    if not tick or not tick.time_msc:
        raise ValueError("empty")
    shift = clock_offset(tick)
    # Native rates include extrema and tick volume between polls. Never
    # synthesize a candle from just the last observed Bid/Ask.
    rates = mt.copy_rates_from_pos(name, period, 0, count)
    if rates is None or not len(rates):
        raise ValueError("empty")
    bars = []
    for r in rates:
        t = (int(r["time"]) - shift) * 1000
        o, h, low, c = (float(r[k]) for k in ("open", "high", "low", "close"))
        if (not all(math.isfinite(p) and p > 0 for p in (o, h, low, c))
                or low > min(o, c) or h < max(o, c)
                or (bars and t <= bars[-1]["timestamp"])):
            raise ValueError("data")
        bars.append(dict(timestamp=t, open=o, high=h, low=low, close=c,
                         volume=int(r["tick_volume"])))
    tick_ms = int(tick.time_msc) - shift * 1000
    trade_disabled = getattr(spec, "trade_mode", None) == getattr(mt, "SYMBOL_TRADE_MODE_DISABLED", 0)
    term_live = True if (time.time() * 1000 - tick_ms <= 30_000) else is_terminal_receiving_live_quotes(shift)
    return dict(
        bars=bars,
        tickTime=tick_ms,
        mode="Last" if spec.chart_mode else "Bid",
        digits=spec.digits,
        tradeDisabled=bool(trade_disabled),
        terminalLive=bool(term_live),
    )


if __name__ == "__main__":
    try:
        for line in sys.stdin:
            req = json.loads(line)
            try:
                result = read_quotes(req)
            except ValueError as exc:
                result = {"error": str(exc)}
            except Exception:
                result = {"error": "data"}
            print(json.dumps({"id": req["id"], **result}, allow_nan=False), flush=True)
    finally:
        mt.shutdown()
