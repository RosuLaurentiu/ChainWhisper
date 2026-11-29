import { useEffect } from 'react';
import useCurrentDexMarketReference from '../../dex/hooks/useCurrentDexMarketReference';
import type { CurrentCheapDexCandidate } from '../../../lib/dexV2Deployment';
import { readP2PDexPoolPrice } from '../../../lib/p2pDexMarketReference';

type P2PDexPoolReferenceProbeProps = {
  candidate: CurrentCheapDexCandidate;
  /** A listed pair of the candidate, in the listed order. */
  pair: readonly [string, string];
  /** Receives the Pool price that may be shown, or null. The price is pair[1] per pair[0]. */
  onPoolPrice: (price: number | null) => void;
};

/**
 * CW-191. Reads the public DEX Pool price for the P2P market reference. Display only.
 * The reader renders its host each second for the age of the price. This part has no output, so that render stays
 * out of the P2P page: the page gets a new value only when the shown price changes.
 */
export default function P2PDexPoolReferenceProbe({ candidate, pair, onPoolPrice }: P2PDexPoolReferenceProbeProps) {
  const reference = useCurrentDexMarketReference(true, candidate, pair);
  const price = readP2PDexPoolPrice(reference, Date.now() / 1000);
  useEffect(() => {
    onPoolPrice(price);
  }, [onPoolPrice, price]);
  useEffect(() => () => onPoolPrice(null), [onPoolPrice]);
  return null;
}
