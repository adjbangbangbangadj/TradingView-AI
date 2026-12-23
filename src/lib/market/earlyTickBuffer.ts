import type { LiveCandleAggregator } from './liveAggregator';
import type { TickStreamEvent } from './stream/types';
import type { Candle } from '../types';

/**
 * Bounded FIFO buffer for live SSE ticks that arrive BEFORE historical `/api/market/klines`
 * resolves during parallel boot. Once history loads and resets the aggregator, `flushInto`
 * deterministically replays buffered ticks onto the trailing historical bar.
 */
export class EarlyTickBuffer {
  private buffer: TickStreamEvent[] = [];

  constructor(private readonly maxSize = 200) {}

  get length(): number {
    return this.buffer.length;
  }

  push(tick: TickStreamEvent): void {
    if (this.buffer.length >= this.maxSize) {
      this.buffer.shift();
    }
    this.buffer.push(tick);
  }

  flushInto(aggregator: LiveCandleAggregator): Candle | null {
    if (this.buffer.length === 0) return aggregator.getCurrentCandle();
    const pending = this.buffer;
    this.buffer = [];
    let latest: Candle | null = aggregator.getCurrentCandle();
    for (const tick of pending) {
      const next = aggregator.applyTick(tick);
      if (next) latest = next;
    }
    return latest;
  }

  reset(): void {
    this.buffer = [];
  }
}
