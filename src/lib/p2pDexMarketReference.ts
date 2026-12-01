import { formatCarbonPriceValue, type CarbonPairReferenceDisplay } from './carbonMarketPrice';
import { RECENT_POOL_PRICE_MAX_AGE_S, type CurrentDexMarketReference } from './currentDexMarketReference';

// Owner decision 2026-11-29 (CW-191): the market reference of a P2P pair is the DEX Pool price when the pair is a DEX
// market on the same chain. Display only: it never feeds a send, a validation, an offer ranking or the agent context.

type P2PDexMarketToken = Readonly<{ address: string; label: string }>;

/** The markets of one DEX candidate: its chain and its listed pairs (see `readCurrentDexDisplay`). */
export type P2PDexMarketSource = Readonly<{
  chainId: bigint | number | string;
  pairs: readonly Readonly<{ tokens: readonly [P2PDexMarketToken, P2PDexMarketToken] }>[];
}>;

export type P2PDexMarket = Readonly<{
  /** Chain and listed token addresses. The same for both orders of the P2P pair. */
  key: string;
  /** DEX pair labels in the listed order: the pair argument of the DEX price reader. */
  pair: readonly [string, string];
  baseLabel: string;
  quoteLabel: string;
  /** The reader gives pair[1] per pair[0]. True: the P2P base is pair[1], so quote per base is 1 / that price. */
  inverted: boolean;
}>;

const ADDRESS_PATTERN = /^0x[0-9a-f]{40}$/u;

const normalizeAddress = (value?: string | null): string => {
  const address = value?.trim().toLowerCase() ?? '';
  return ADDRESS_PATTERN.test(address) ? address : '';
};

const readChainId = (value: bigint | number | string | null | undefined): bigint | null => {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  try {
    return BigInt(value);
  } catch {
    return null;
  }
};

const isPositiveFiniteNumber = (value: number): boolean => Number.isFinite(value) && value > 0;

/** Maps a P2P token pair to a DEX market of the candidate. Null: no DEX market for this pair on this chain. */
export const resolveP2PDexMarket = ({
  source,
  chainId,
  baseAddress,
  quoteAddress
}: {
  source: P2PDexMarketSource | null | undefined;
  chainId: bigint | number | string | null | undefined;
  baseAddress?: string | null;
  quoteAddress?: string | null;
}): P2PDexMarket | null => {
  const sourceChainId = readChainId(source?.chainId);
  if (!source || sourceChainId === null || sourceChainId !== readChainId(chainId)) {
    return null;
  }
  const base = normalizeAddress(baseAddress);
  const quote = normalizeAddress(quoteAddress);
  if (!base || !quote || base === quote) {
    return null;
  }

  for (const { tokens: [token0, token1] } of source.pairs) {
    const address0 = token0.address.toLowerCase();
    const address1 = token1.address.toLowerCase();
    const inverted = address0 === quote && address1 === base;
    if (!inverted && !(address0 === base && address1 === quote)) {
      continue;
    }
    return Object.freeze({
      key: `${sourceChainId}:${address0}:${address1}`,
      pair: Object.freeze([token0.label, token1.label] as const),
      baseLabel: inverted ? token1.label : token0.label,
      quoteLabel: inverted ? token0.label : token1.label,
      inverted
    });
  }
  return null;
};

/**
 * The Pool price that the P2P page may show: a current price, or the last recorded price while it is younger than the
 * limit. Null in every other state, so that the caller uses its next source.
 */
export const readP2PDexPoolPrice = (
  reference: CurrentDexMarketReference | null | undefined,
  nowSeconds: number,
  maxAgeSeconds: number = RECENT_POOL_PRICE_MAX_AGE_S
): number | null => {
  if (!reference || (reference.status !== 'available' && reference.status !== 'last-known')) {
    return null;
  }
  if (!isPositiveFiniteNumber(reference.price)) {
    return null;
  }
  if (reference.status === 'last-known') {
    // Same age rule as the DEX header: count from the later of the publish time and the last read that found it current.
    const confirmedAt = Math.max(Number(reference.sampledAt), Number(reference.checkedAt ?? 0));
    const age = Math.max(0, Math.floor(nowSeconds) - confirmedAt);
    if (!Number.isFinite(age) || age >= maxAgeSeconds) {
      return null;
    }
  }
  return reference.price;
};

/** `poolPrice` is the reader price for `market.pair` (pair[1] per pair[0]). The label uses the Carbon label format. */
export const formatP2PDexPoolReferenceDisplay = (
  market: P2PDexMarket | null | undefined,
  poolPrice: number | null | undefined,
  { inverted = false }: { inverted?: boolean } = {}
): CarbonPairReferenceDisplay | null => {
  if (!market || typeof poolPrice !== 'number' || !isPositiveFiniteNumber(poolPrice)) {
    return null;
  }
  const quotePerBase = market.inverted ? 1 / poolPrice : poolPrice;
  const shownPrice = inverted ? 1 / quotePerBase : quotePerBase;
  if (!isPositiveFiniteNumber(quotePerBase) || !isPositiveFiniteNumber(shownPrice)) {
    return null;
  }

  const baseSymbol = inverted ? market.quoteLabel : market.baseLabel;
  const quoteSymbol = inverted ? market.baseLabel : market.quoteLabel;
  const basisLabel = `${quoteSymbol}/${baseSymbol}`;
  return {
    basisLabel,
    label: `Pool price ${formatCarbonPriceValue(shownPrice)} ${basisLabel}`,
    title: 'DEX Pool price. Display only; it excludes Limit orders.',
    source: 'dex-pool',
    price: quotePerBase
  };
};
