import { ArrowLeftRight, ChevronDown } from 'lucide-react';
import type { P2PTradingHeaderContext } from '../../features/trading/components/P2PTradingPage.helpers';
import { CURRENT_DEX_DISPLAY_PAIR, CURRENT_DEX_DISPLAY_TOKENS, readCurrentDexDisplay } from '../../lib/currentDexDisplay';
import type { CurrentCheapDexIdentity } from '../../lib/dexV2Deployment';
import type { CurrentDexMarketReference } from '../../lib/currentDexMarketReference';
import { AppTooltip } from '../../shared/ui/AppTooltip';

export type TradingPair = readonly [string, string];
// Owner plan 2026-11-28 (CW-168): the price service publishes at most once per 300 s per market, and each C1 or swap
// transaction makes the live Core reference unavailable for a short time. A published price younger than this limit
// (300 s plus a 120 s margin) keeps the live presentation with an "Updating" hint. Display only: it is not a quote and
// it does not make the reference available to estimates.
export const RECENT_POOL_PRICE_MAX_AGE_S = 420;
export const SUCCESSOR_TESTNET_PAIRS: readonly TradingPair[] = Object.freeze([
  Object.freeze(['BCN', 'HBR'] as const),
  Object.freeze(['BCN', 'EMBR'] as const),
  Object.freeze(['BCN', 'ORBT'] as const),
  Object.freeze(['HBR', 'EMBR'] as const),
  Object.freeze(['HBR', 'ORBT'] as const),
  Object.freeze(['EMBR', 'ORBT'] as const)
]);

// Owner decision 2026-11-18: one lettered circle per token in its own colour (CSS tones), on the pair button and in
// each pair row. Other symbols (P2P tokens) use the neutral tone.
const TOKEN_TONES: Readonly<Record<string, string>> = Object.freeze({ BCN: 'bcn', HBR: 'hbr', EMBR: 'embr', ORBT: 'orbt' });
const TokenMark = ({ symbol, className }: { symbol: string; className?: string }) =>
  <span className={className ? `trading-token-mark ${className}` : 'trading-token-mark'} data-token-tone={TOKEN_TONES[symbol] ?? 'other'}
    aria-hidden="true">{symbol.slice(0, 1).toUpperCase()}</span>;
const samePool = (a: TradingPair, b: TradingPair) => a[0] === b[0] && a[1] === b[1] || a[0] === b[1] && a[1] === b[0];
// Owner decision 2026-11-18: the P2P market picker shows the plain symbol. Private is the normal case and needs no
// text; a public or native token keeps its kind so a public leg stays visible. The shared option labels are unchanged.
const p2pOptionLabel = (option: { label: string; kindLabel?: string }) => {
  const symbol = option.label.replace(/^✓\s*/u, '').replace(/\s*\((?:private|ecosystem|public|native)\)\s*$/iu, '').trim();
  return option.kindLabel && option.kindLabel !== 'Private' ? `${symbol} · ${option.kindLabel}` : symbol;
};

type TradingProductSwitchProps = {
  onNavigate: (product: 'dex' | 'p2p') => void;
  priceDisplayInverted: boolean;
  onPriceDisplayInvertedChange: (inverted: boolean) => void;
  marketReference?: CurrentDexMarketReference;
  dexCandidate?: CurrentCheapDexIdentity;
} & ({ activeProduct: 'dex'; selectedPair: TradingPair; onSelectedPairChange: (pair: TradingPair) => void; p2pMarket?: never }
  | { activeProduct: 'p2p'; p2pMarket: P2PTradingHeaderContext; selectedPair?: never; onSelectedPairChange?: never });

export default function TradingProductSwitch(props: TradingProductSwitchProps) {
  const {
  activeProduct,
  onNavigate,
  onSelectedPairChange,
  priceDisplayInverted,
  onPriceDisplayInvertedChange,
  marketReference,
  dexCandidate
  } = props;
  const p2pMarket = props.activeProduct === 'p2p' ? props.p2pMarket : null;
  const selectedPair: TradingPair = props.activeProduct === 'dex' ? props.selectedPair
    : [props.p2pMarket.baseToken?.symbol ?? 'Base', props.p2pMarket.quoteToken?.symbol ?? 'Quote'];
  const dexDisplay = activeProduct === 'dex' && dexCandidate ? readCurrentDexDisplay(dexCandidate) : null;
  if (dexDisplay && !dexDisplay.pairs.some(({ tokens }) =>
    tokens[0].label === selectedPair[0] && tokens[1].label === selectedPair[1] ||
    tokens[1].label === selectedPair[0] && tokens[0].label === selectedPair[1])) {
    throw new Error('Displayed pair is outside the selected DEX candidate.');
  }
  const displayPair = activeProduct === 'dex' && !dexDisplay ? CURRENT_DEX_DISPLAY_PAIR : selectedPair;
  const baseSymbol = priceDisplayInverted ? displayPair[1] : displayPair[0];
  const quoteSymbol = priceDisplayInverted ? displayPair[0] : displayPair[1];
  const rateInverted = priceDisplayInverted;
  const rateBaseSymbol = rateInverted ? displayPair[1] : displayPair[0];
  const rateQuoteSymbol = rateInverted ? displayPair[0] : displayPair[1];
  const hasPrice = marketReference?.status === 'available' || marketReference?.status === 'last-known';
  const marketPrice = hasPrice ? rateInverted ? 1/marketReference.price : marketReference.price : null;
  const marketLabel = marketPrice !== null ? `${marketPrice.toLocaleString('en',{maximumSignificantDigits:6})} ${rateQuoteSymbol}/${rateBaseSymbol}` :
    marketReference?.status === 'loading' ? 'Checking price' : marketReference?.status === 'stale' ? 'Price stale' : 'Price unavailable';
  const sampleAge = hasPrice
    ? Math.max(0, Math.floor(Date.now() / 1000) - Number(marketReference.status==='available'?marketReference.checkedAt??marketReference.sampledAt:marketReference.sampledAt)) : null;
  // The age of a last Pool price counts from the later of its publish time and the last read that found it current.
  const confirmedAge = marketReference?.status === 'last-known'
    ? Math.max(0, Math.floor(Date.now() / 1000) - Math.max(Number(marketReference.sampledAt), Number(marketReference.checkedAt ?? 0))) : null;
  const updating = confirmedAge !== null && confirmedAge < RECENT_POOL_PRICE_MAX_AGE_S;
  const lastKnown = marketReference?.status === 'last-known' && !updating;
  const updatingAge = updating ? confirmedAge < 60 ? `${confirmedAge}s ago` : `${Math.floor(confirmedAge / 60)}m ago` : null;
  const lastSampleTime = lastKnown ? new Date(Number(marketReference.sampledAt)*1000).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'}) : null;
  // A recent record shows its age, like the live state. An older record shows its date and time.
  const lastSampleLabel = !lastKnown || sampleAge === null ? null : sampleAge < 60 ? `${sampleAge}s ago` : sampleAge < 3600 ? `${Math.floor(sampleAge / 60)}m ago` : lastSampleTime;
  const p2pTokenSelect = (side: 'buy' | 'sell', label: string, selection: string, otherSelection: string) => p2pMarket ?
    <label className="trading-market-token-choice">{label}<select aria-label={label} value={selection} disabled={p2pMarket.disabled}
      onChange={event => {
        const option = p2pMarket.tokenOptions.find(item => item.value === event.currentTarget.value);
        if (!p2pMarket.disabled && option && option.value !== otherSelection) p2pMarket.onTokenSelectionChange(side, option.value);
      }}>
      {p2pMarket.tokenOptions.map(option => <option key={option.value} value={option.value} disabled={option.value === otherSelection}
        title={option.addressLabel ?? option.value}>{p2pOptionLabel(option)}</option>)}
    </select></label> : null;
  // Owner decision 2026-11-18: the DEX picker uses the same Base and Quote dropdowns as P2P. A token is offered only when
  // it forms a listed current-contract Pool with the other side, so every choice stays inside the selected candidate.
  const dexTokens = dexDisplay?.tokens.map(token => token.label) ?? [];
  const dexPairListed = (base: string, quote: string) => base !== quote &&
    Boolean(dexDisplay?.pairs.some(({ tokens }) => samePool([tokens[0].label, tokens[1].label], [base, quote])));
  const dexTokenSelect = (side: 0 | 1, label: string) => dexDisplay ?
    <label className="trading-market-token-choice">{label}<select aria-label={label} value={selectedPair[side]}
      onChange={event => {
        const value = event.currentTarget.value;
        const next: TradingPair = side === 0 ? [value, selectedPair[1]] : [selectedPair[0], value];
        if (dexPairListed(next[0], next[1])) onSelectedPairChange?.(next);
      }}>
      {dexTokens.map(symbol => <option key={symbol} value={symbol}
        disabled={!dexPairListed(side === 0 ? symbol : selectedPair[0], side === 0 ? selectedPair[1] : symbol)}>{symbol}</option>)}
    </select></label> : null;

  return (
    <nav className="trading-product-bar" aria-label="Trading product">
      <div className="trading-market-context">
        <details className="trading-market-pair-picker" onKeyDown={event => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }}>
          <summary className="trading-market-pair" aria-label={`Selected displayed pair ${baseSymbol} and ${quoteSymbol}`}>
            <TokenMark symbol={baseSymbol} className="trading-market-token trading-market-token-base" />
            <TokenMark symbol={quoteSymbol} className="trading-market-token trading-market-token-quote" />
            <strong>{baseSymbol} / {quoteSymbol}</strong>
            <ChevronDown size={18} aria-hidden="true" />
          </summary>
          <div className="trading-market-token-menu">
            {activeProduct === 'dex' ? <section className="trading-market-catalog trading-market-catalog-single trading-market-catalog-pair">
              <header><span>{dexDisplay ? 'Market pair' : 'Current Testnet pair'}</span><small>COTI Testnet</small></header>
              {dexTokenSelect(0, 'Base token')}
              {dexTokenSelect(1, 'Quote token')}
              <details className="trading-market-token-details"><summary>Token contracts</summary>
                {(dexDisplay?.tokens ?? CURRENT_DEX_DISPLAY_TOKENS).map(token => <p className="dex-token-identity" key={token.address}><strong>{token.label}</strong><small>{token.address}</small></p>)}
              </details>
            </section> : p2pMarket ? <section className="trading-market-catalog trading-market-catalog-single trading-market-catalog-pair">
              <header><span>Market pair</span><small>Current network tokens</small></header>
              {p2pTokenSelect('buy', 'Base token', p2pMarket.baseSelection, p2pMarket.quoteSelection)}
              {p2pTokenSelect('sell', 'Quote token', p2pMarket.quoteSelection, p2pMarket.baseSelection)}
            </section> : null}
          </div>
        </details>
        <div className="trading-market-ratio">
          {activeProduct === 'p2p' ? <span>Price ratio</span> : null}
          <div>
            <AppTooltip text="Reverse price display"><button
              type="button"
              className="trading-ratio-trigger"
              onClick={() => onPriceDisplayInvertedChange(!priceDisplayInverted)}
              aria-label={`Reverse price display to 1 ${rateQuoteSymbol} priced in ${rateBaseSymbol}`}
            >
              <strong
                key={rateInverted ? 'ratio-inverted' : 'ratio-forward'}
                className="trading-ratio-value"
                aria-live="polite"
                aria-atomic="true"
              >
                {rateQuoteSymbol}/{rateBaseSymbol}
              </strong>
              <ArrowLeftRight size={15} strokeWidth={2.1} aria-hidden="true" />
            </button></AppTooltip>
          </div>
        </div>
        <div className="trading-market-change" data-price-state={activeProduct === 'dex' ? updating ? 'updating' : marketReference?.status ?? 'unavailable' : p2pMarket?.reference ? 'available' : 'unavailable'}>
          {/* CW-181: one short label on every network. The wallet control shows the network. The age of the live price
              is a ring that empties over the 120 s that the price stays valid; its tooltip and name hold the seconds. */}
          <span>{activeProduct === 'dex' ? lastKnown ? 'Last Pool price' : 'Pool price' : 'Market reference'}</span>
          <AppTooltip text={activeProduct === 'dex' ? 'Rounded Pool reference · excludes Limits' : p2pMarket?.reference?.title}>
            <strong>{activeProduct === 'dex' ? marketLabel : p2pMarket?.reference?.label ?? 'Price unavailable'}</strong>
          </AppTooltip>
          {activeProduct === 'dex' && updating ? <AppTooltip text={`Pool price confirmed ${updatingAge}. Pools are changing; the price service publishes a new price at most every 5 minutes.`}><small aria-label="Pool price updating">{`Updating · ${updatingAge}`}</small></AppTooltip> : activeProduct === 'dex' && lastSampleTime ? <AppTooltip text={`${lastSampleTime} · Last recorded public Pool price. Current market price is not verified.`}><small>{`Recorded ${lastSampleLabel}`}</small></AppTooltip> : activeProduct === 'dex' && sampleAge !== null ? <AppTooltip text={`${sampleAge}s ago · ${marketReference?.status==='available'&&marketReference.checkedAt?'valid for 120s after the last check':'expires after 120s'}`}><small className="trading-price-age" role="img" data-age={sampleAge >= 90 ? 'old' : undefined}
            aria-label={`${marketReference?.status==='available'&&marketReference.checkedAt?'Market check age':'Market sample age'}: ${sampleAge}s`}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5" /><circle cx="10" cy="10" r="7.5" pathLength={100} strokeDasharray="100" strokeDashoffset={Math.min(100, Math.round(sampleAge / 120 * 100))} /></svg>
          </small></AppTooltip> : null}
        </div>
        <div className="trading-product-switch">
          <button
            type="button"
            className={activeProduct === 'dex' ? 'active' : undefined}
            aria-current={activeProduct === 'dex' ? 'page' : undefined}
            onClick={() => onNavigate('dex')}
          >
            DEX
          </button>
          <button
            type="button"
            className={activeProduct === 'p2p' ? 'active' : undefined}
            aria-current={activeProduct === 'p2p' ? 'page' : undefined}
            onClick={() => onNavigate('p2p')}
          >
            P2P
          </button>
        </div>
      </div>
    </nav>
  );
}
