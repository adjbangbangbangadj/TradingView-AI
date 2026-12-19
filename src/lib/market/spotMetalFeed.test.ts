import { describe, expect, it } from 'vitest';
import { parseEastmoneySpotQuote, parseSwissquoteSpotQuote } from './spotMetalFeed';

describe('spot metals live quote parsers', () => {
  it('parses the newest Swissquote snapshot using the median mid-price across spread profiles', () => {
    const raw = [
      {
        topo: { platform: 'OldBook', server: 'Live1' },
        ts: 1_797_602_000_000,
        spreadProfilePrices: [
          { spreadProfile: 'premium', bid: 50, ask: 52 },
          { spreadProfile: 'prime', bid: 50, ask: 52 },
        ],
      },
      {
        topo: { platform: 'SwissquoteLtd', server: 'Live5' },
        ts: 1_797_602_633_259,
        spreadProfilePrices: [
          { spreadProfile: 'premium', bid: 3636.921, ask: 3637.579 },
          { spreadProfile: 'prime', bid: 3636.931, ask: 3637.569 },
          { spreadProfile: 'elite', bid: 3636.998, ask: 3637.502 },
        ],
      },
    ];

    const q = parseSwissquoteSpotQuote(raw, 'XAUUSD');
    expect(q).toEqual({
      price: 3637.25,
      timestamp: 1_797_602_633_259,
      source: 'swissquote_spot',
    });
  });

  it('ignores invalid Swissquote rows and profiles', () => {
    expect(parseSwissquoteSpotQuote([], 'XAUUSD')).toBeNull();
    expect(parseSwissquoteSpotQuote({ data: [] }, 'XAUUSD')).toBeNull();
    expect(
      parseSwissquoteSpotQuote(
        [
          { ts: 123, spreadProfilePrices: [{ bid: 100, ask: 101 }] },
          {
            ts: 1_797_602_633_259,
            spreadProfilePrices: [
              { bid: 0, ask: 101 },
              { bid: 105, ask: 100 },
              { bid: null, ask: 100 },
            ],
          },
        ],
        'XAUUSD',
      ),
    ).toBeNull();
  });

  it('parses Eastmoney global commodity snapshot fields (f43/f59/f86/f170)', () => {
    const q = parseEastmoneySpotQuote({
      rc: 0,
      data: { f43: 363681, f59: 2, f86: 1797602426, f170: -157 },
    });
    expect(q).toEqual({
      price: 3636.81,
      timestamp: 1797602426000,
      priceChangePercent: -1.57,
      source: 'eastmoney_spot',
    });
    expect(parseEastmoneySpotQuote({ data: { f43: '-', f86: 1797602426 } })).toBeNull();
    expect(parseEastmoneySpotQuote({ data: { f43: 363681, f86: 0 } })).toBeNull();
  });
});
