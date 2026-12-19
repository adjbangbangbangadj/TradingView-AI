import type { MarketAdapter } from './adapter';
import { alpacaAdapter } from './adapters/alpacaAdapter';
import { binanceAdapter } from './adapters/binanceAdapter';
import { commodityAdapter } from './adapters/commodityAdapter';
import { mt5Adapter } from './adapters/mt5Adapter';
import { customBridgeAdapter } from './adapters/customBridgeAdapter';
import { eastmoneyAdapter } from './adapters/eastmoneyAdapter';
import { eastmoneyUsAdapter } from './adapters/eastmoneyUsAdapter';
import { finnhubAdapter } from './adapters/finnhubAdapter';
import { indexFuturesAdapter } from './adapters/indexFuturesAdapter';
import { okxAdapter } from './adapters/okxAdapter';
import { polygonAdapter } from './adapters/polygonAdapter';
import { yahooAdapter } from './adapters/yahooAdapter';
import { MARKET_META } from './catalog';
import type { MarketType, ProviderId } from '../types';

const ADAPTER_MAP: Record<ProviderId, MarketAdapter> = {
  binance: binanceAdapter,
  mt5: mt5Adapter,
  okx: okxAdapter,
  eastmoney_us: eastmoneyUsAdapter,
  yahoo: yahooAdapter,
  finnhub: finnhubAdapter,
  alpaca: alpacaAdapter,
  polygon: polygonAdapter,
  eastmoney: eastmoneyAdapter,
  eastmoney_commodity: commodityAdapter,
  eastmoney_futures: indexFuturesAdapter,
  custom_http: customBridgeAdapter,
};

export function resolveAdapter(market: MarketType, provider?: ProviderId | null): MarketAdapter {
  const pid = provider && MARKET_META[market].providers.includes(provider)
    ? provider
    : MARKET_META[market].defaultProvider;
  return ADAPTER_MAP[pid];
}
