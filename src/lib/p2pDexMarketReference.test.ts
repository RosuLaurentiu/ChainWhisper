import { describe, expect, it } from 'vitest';
import { formatCarbonPriceValue } from './carbonMarketPrice';
import { readCurrentDexDisplay } from './currentDexDisplay';
import { RECENT_POOL_PRICE_MAX_AGE_S } from './currentDexMarketReference';
import { STAGED_SHARED_HISTORY_DEX_CANDIDATE } from './dexV2Deployment';
import {
  formatP2PDexPoolReferenceDisplay,
  readP2PDexPoolPrice,
  resolveP2PDexMarket,
  type P2PDexMarketSource
} from './p2pDexMarketReference';

const AAA = { address: '0xAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAa', label: 'AAA' };
const BBB = { address: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', label: 'BBB' };
const CCC = { address: '0xcccccccccccccccccccccccccccccccccccccccc', label: 'CCC' };
// AAA/BBB and AAA/CCC are markets. BBB/CCC is not a market, although both tokens are in the candidate.
const source: P2PDexMarketSource = { chainId: '7082400', pairs: [{ tokens: [AAA, BBB] }, { tokens: [AAA, CCC] }] };

describe('resolveP2PDexMarket', () => {
  it('maps a P2P pair in the listed order', () => {
    expect(resolveP2PDexMarket({
      source, chainId: 7082400, baseAddress: AAA.address.toLowerCase(), quoteAddress: BBB.address.toUpperCase().replace('0X', '0x')
    })).toEqual({
      key: `7082400:${AAA.address.toLowerCase()}:${BBB.address}`,
      pair: ['AAA', 'BBB'],
      baseLabel: 'AAA',
      quoteLabel: 'BBB',
      inverted: false
    });
  });

  it('maps the reverse order to the same market and marks it as inverted', () => {
    const forward = resolveP2PDexMarket({ source, chainId: 7082400n, baseAddress: AAA.address, quoteAddress: BBB.address });
    const reverse = resolveP2PDexMarket({ source, chainId: '7082400', baseAddress: BBB.address, quoteAddress: AAA.address });
    expect(reverse).toMatchObject({ pair: ['AAA', 'BBB'], baseLabel: 'BBB', quoteLabel: 'AAA', inverted: true });
    expect(reverse?.key).toBe(forward?.key);
  });

  it('returns null for a token that the candidate does not hold', () => {
    expect(resolveP2PDexMarket({
      source, chainId: 7082400, baseAddress: AAA.address, quoteAddress: '0xdddddddddddddddddddddddddddddddddddddddd'
    })).toBeNull();
    expect(resolveP2PDexMarket({ source, chainId: 7082400, baseAddress: AAA.address, quoteAddress: undefined })).toBeNull();
    expect(resolveP2PDexMarket({ source, chainId: 7082400, baseAddress: AAA.address, quoteAddress: 'BBB' })).toBeNull();
    expect(resolveP2PDexMarket({ source, chainId: 7082400, baseAddress: AAA.address, quoteAddress: AAA.address })).toBeNull();
  });

  it('returns null on another chain', () => {
    const pair = { baseAddress: AAA.address, quoteAddress: BBB.address };
    expect(resolveP2PDexMarket({ source, chainId: 2632500, ...pair })).toBeNull();
    expect(resolveP2PDexMarket({ source, chainId: null, ...pair })).toBeNull();
    expect(resolveP2PDexMarket({ source, chainId: 'not-a-chain', ...pair })).toBeNull();
    expect(resolveP2PDexMarket({ source: null, chainId: 7082400, ...pair })).toBeNull();
  });

  it('returns null when both tokens are in the candidate but the pair is not listed', () => {
    expect(resolveP2PDexMarket({ source, chainId: 7082400, baseAddress: BBB.address, quoteAddress: CCC.address })).toBeNull();
    expect(resolveP2PDexMarket({ source, chainId: 7082400, baseAddress: CCC.address, quoteAddress: BBB.address })).toBeNull();
  });

  it('maps every listed pair of the current candidate in both orders', () => {
    const candidate = STAGED_SHARED_HISTORY_DEX_CANDIDATE;
    const current: P2PDexMarketSource = { chainId: candidate.chainId, pairs: readCurrentDexDisplay(candidate).pairs };
    expect(current.pairs.length).toBeGreaterThan(0);
    for (const { tokens: [token0, token1] } of current.pairs) {
      const forward = resolveP2PDexMarket({
        source: current, chainId: candidate.chainId, baseAddress: token0.address.toUpperCase().replace('0X', '0x'), quoteAddress: token1.address
      });
      const reverse = resolveP2PDexMarket({
        source: current, chainId: candidate.chainId, baseAddress: token1.address, quoteAddress: token0.address
      });
      expect(forward).toMatchObject({ pair: [token0.label, token1.label], baseLabel: token0.label, inverted: false });
      expect(reverse).toMatchObject({ pair: [token0.label, token1.label], baseLabel: token1.label, inverted: true });
    }
  });
});

describe('readP2PDexPoolPrice', () => {
  const now = 1_800_000_000;

  it('uses a current price and a recent last price', () => {
    expect(readP2PDexPoolPrice({ status: 'available', price: 2, sampledAt: String(now - 5000), revision: '1' }, now)).toBe(2);
    expect(readP2PDexPoolPrice({ status: 'last-known', price: 2, sampledAt: String(now - 30), revision: '1' }, now)).toBe(2);
    expect(readP2PDexPoolPrice({
      status: 'last-known', price: 2, sampledAt: String(now - RECENT_POOL_PRICE_MAX_AGE_S + 1), revision: '1'
    }, now)).toBe(2);
    // The last read that found the price current counts, as in the DEX header.
    expect(readP2PDexPoolPrice({
      status: 'last-known', price: 2, sampledAt: String(now - 5000), checkedAt: String(now - 60), revision: '1'
    }, now)).toBe(2);
  });

  it('rejects an old last price and every state without a price', () => {
    expect(readP2PDexPoolPrice({
      status: 'last-known', price: 2, sampledAt: String(now - RECENT_POOL_PRICE_MAX_AGE_S), revision: '1'
    }, now)).toBeNull();
    expect(readP2PDexPoolPrice({
      status: 'last-known', price: 2, sampledAt: String(now - 5000), checkedAt: String(now - 600), revision: '1'
    }, now)).toBeNull();
    for (const status of ['loading', 'stale', 'unavailable'] as const) {
      expect(readP2PDexPoolPrice({ status }, now)).toBeNull();
    }
    expect(readP2PDexPoolPrice(null, now)).toBeNull();
    expect(readP2PDexPoolPrice({ status: 'available', price: 0, sampledAt: String(now), revision: '1' }, now)).toBeNull();
    expect(readP2PDexPoolPrice({ status: 'available', price: Number.NaN, sampledAt: String(now), revision: '1' }, now)).toBeNull();
  });
});

describe('formatP2PDexPoolReferenceDisplay', () => {
  const forward = resolveP2PDexMarket({ source, chainId: 7082400, baseAddress: AAA.address, quoteAddress: BBB.address });
  const reverse = resolveP2PDexMarket({ source, chainId: 7082400, baseAddress: BBB.address, quoteAddress: AAA.address });

  it('shows quote per base with the Carbon number format', () => {
    // The reader gives BBB per AAA for the listed pair [AAA, BBB].
    expect(formatP2PDexPoolReferenceDisplay(forward, 4)).toEqual({
      basisLabel: 'BBB/AAA',
      label: 'Pool price 4 BBB/AAA',
      title: 'DEX Pool price. Display only; it excludes Limit orders.',
      source: 'dex-pool',
      price: 4
    });
    expect(formatP2PDexPoolReferenceDisplay(forward, 1.23456789)?.label)
      .toBe(`Pool price ${formatCarbonPriceValue(1.23456789)} BBB/AAA`);
  });

  it('turns the price when the P2P base is the second listed token', () => {
    expect(formatP2PDexPoolReferenceDisplay(reverse, 4)).toMatchObject({
      basisLabel: 'AAA/BBB', label: 'Pool price 0.25 AAA/BBB', source: 'dex-pool', price: 0.25
    });
  });

  it('reverses the label for the inverted display and keeps the numeric price', () => {
    expect(formatP2PDexPoolReferenceDisplay(forward, 4, { inverted: true })).toMatchObject({
      basisLabel: 'AAA/BBB', label: 'Pool price 0.25 AAA/BBB', price: 4
    });
    expect(formatP2PDexPoolReferenceDisplay(reverse, 4, { inverted: true })).toMatchObject({
      basisLabel: 'BBB/AAA', label: 'Pool price 4 BBB/AAA', price: 0.25
    });
  });

  it('returns null without a market or a usable price', () => {
    expect(formatP2PDexPoolReferenceDisplay(null, 4)).toBeNull();
    expect(formatP2PDexPoolReferenceDisplay(forward, null)).toBeNull();
    expect(formatP2PDexPoolReferenceDisplay(forward, 0)).toBeNull();
    expect(formatP2PDexPoolReferenceDisplay(forward, Number.POSITIVE_INFINITY)).toBeNull();
  });
});
