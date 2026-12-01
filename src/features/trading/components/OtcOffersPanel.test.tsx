import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import OtcOffersPanel from './OtcOffersPanel';
import { P2P_WALLET_REQUIRED_MESSAGE } from '../p2pWalletNotice';

describe('Offers navigation and units', () => {
  it('uses the trade terminal link entry and keeps the complete rate units', () => {
    const noop = vi.fn();
    const markup = renderToStaticMarkup(<OtcOffersPanel actionMode="buy" linkedActionModes={{buy:false,sell:false}}
      pinnedTrade={null} pinnedTradeKey="" sellTokenSelection="custom" buyTokenSelection="custom" tokenOptions={[]}
      displayQuote={null} bestQuote={null} quoteCandidates={[]} carbonReference={null} priceDisplayInverted={false}
      marketLabel="BCN / HBR" filtersOpen={false} filtersActive={false} filterResultSummary="" loadingOffers={false}
      offersError="" typeFilter="all" typeFilterOptions={[]} onActionModeChange={noop} onToggleFilters={noop}
      onTypeFilterChange={noop} onClearFilters={noop} onRetryOffers={noop} onOpenTradeLink={noop}
      onClearPinnedOrder={noop} onCreateLimitOrder={noop} onOpenQuote={noop} formatAvailability={()=>'Unavailable'} />);
    expect(markup).toContain('Open a private trade link');
    const linkButton = markup.slice(markup.lastIndexOf('<button', markup.indexOf('Open a private trade link')));
    expect(linkButton.startsWith('<button type="button" class="standalone-trade-secondary-btn">')).toBe(true);
    expect(markup).not.toContain('Paste a private trade link');
    expect(markup).not.toContain('<form');
    expect(markup).toMatch(/Rate \(.*\/.*\)/);
    expect(noop).not.toHaveBeenCalled();
  });

  // CW-191. The market row names the price source and uses the numeric price of the reference when it has one.
  const marketRowMarkup = (carbonReference: ComponentProps<typeof OtcOffersPanel>['carbonReference'], priceDisplayInverted = false) => {
    const noop = vi.fn();
    const markup = renderToStaticMarkup(<OtcOffersPanel actionMode="buy" linkedActionModes={{buy:false,sell:false}}
      pinnedTrade={null} pinnedTradeKey="" sellTokenSelection="custom" buyTokenSelection="custom" tokenOptions={[]}
      bestQuote={null} quoteCandidates={[]} carbonReference={carbonReference} priceDisplayInverted={priceDisplayInverted}
      marketLabel="BCN / HBR" filtersOpen={false} filtersActive={false} filterResultSummary="" loadingOffers={false}
      offersError="" typeFilter="all" typeFilterOptions={[]} onActionModeChange={noop} onToggleFilters={noop}
      onTypeFilterChange={noop} onClearFilters={noop} onRetryOffers={noop} onOpenTradeLink={noop}
      onClearPinnedOrder={noop} onCreateLimitOrder={noop} onOpenQuote={noop} formatAvailability={()=>'Unavailable'} />);
    const start = markup.indexOf('<div class="p2p-offers-market-row"');
    return markup.slice(start, markup.indexOf('</div>', start));
  };
  it('names the DEX Pool price and shows quote per base from the numeric price', () => {
    const title = 'DEX Pool price. Display only; it excludes Limit orders.';
    const row = marketRowMarkup({ label: 'Pool price 4 HBR/BCN', title, basisLabel: 'HBR/BCN', source: 'dex-pool', price: 4 });
    expect(row).toContain('<span>DEX Pool price</span>');
    expect(row).toContain('<strong>4 QUOTE</strong>');
    expect(row).not.toContain('Carbon');
    // The header label is already reversed in the inverted display. The numeric price stays quote per base.
    const inverted = marketRowMarkup({ label: 'Pool price 0.25 BCN/HBR', title, basisLabel: 'BCN/HBR', source: 'dex-pool', price: 4 }, true);
    expect(inverted).toContain('<span>DEX Pool price</span>');
    expect(inverted).toContain('<strong>0.25 BASE</strong>');
  });
  it('keeps the Carbon text for a Carbon reference and the label number for a reference without a price', () => {
    const carbon = marketRowMarkup({ label: 'Carbon price 0.5 COTI/WISP', title: 'Carbon market price for WISP/COTI.', basisLabel: 'COTI/WISP', source: 'carbon', price: 0.5 });
    expect(carbon).toContain('<span>Carbon market reference</span>');
    expect(carbon).toContain('<strong>0.5 QUOTE</strong>');
    const labelOnly = marketRowMarkup({ label: '0.247 cwTPQ', title: 'Carbon market reference', basisLabel: 'cwTPQ/cwTPB' });
    expect(labelOnly).toContain('<span>Carbon market reference</span>');
    expect(labelOnly).toContain('<strong>0.247 QUOTE</strong>');
  });
  it('shows Unavailable without a source name when there is no reference', () => {
    const row = marketRowMarkup(null);
    expect(row).toContain('<span>Market reference</span>');
    expect(row).toContain('<strong>Unavailable</strong>');
    expect(row).not.toContain('Carbon');
    expect(row).not.toContain('DEX Pool price');
  });

  // CW-097. No wallet session is a normal state: a neutral "Wallet needed" note, not the error box.
  const offersMarkup = (offersError: string, onConnectWallet?: () => void) => {
    const noop = vi.fn();
    return renderToStaticMarkup(<OtcOffersPanel actionMode="buy" linkedActionModes={{buy:false,sell:false}}
      pinnedTrade={null} pinnedTradeKey="" sellTokenSelection="custom" buyTokenSelection="custom" tokenOptions={[]}
      displayQuote={null} bestQuote={null} quoteCandidates={[]} carbonReference={null} priceDisplayInverted={false}
      marketLabel="BCN / HBR" filtersOpen={false} filtersActive={false} filterResultSummary="0 offers" loadingOffers={false}
      offersError={offersError} typeFilter="all" typeFilterOptions={[]} onActionModeChange={noop} onToggleFilters={noop}
      onTypeFilterChange={noop} onClearFilters={noop} onRetryOffers={noop} onConnectWallet={onConnectWallet} onOpenTradeLink={noop}
      onClearPinnedOrder={noop} onCreateLimitOrder={noop} onOpenQuote={noop} formatAvailability={()=>'Unavailable'} />);
  };
  it('shows a neutral Wallet needed note without a wallet session and keeps the error box for load failures', () => {
    const waiting = offersMarkup(P2P_WALLET_REQUIRED_MESSAGE);
    expect(waiting).toContain('wallet-needed-notice" role="status"');
    expect(waiting).toContain(P2P_WALLET_REQUIRED_MESSAGE);
    expect(waiting).not.toContain('Offers could not be loaded');
    const failed = offersMarkup('Offer book read failed.');
    expect(failed).toContain('class="p2p-offers-empty is-error" role="alert"');
    expect(failed).toContain('<strong>Offers could not be loaded</strong>');
    expect(failed).toContain('Try again');
  });
  // CW-189. With a connect action the wallet note offers it; a load failure keeps the retry.
  it('offers Connect wallet in the Wallet needed note and Try again after a load failure', () => {
    const connect = vi.fn();
    const waiting = offersMarkup(P2P_WALLET_REQUIRED_MESSAGE, connect);
    expect(waiting).toContain('>Connect wallet</button>');
    expect(waiting).not.toContain('Try again');
    expect(offersMarkup(P2P_WALLET_REQUIRED_MESSAGE)).toContain('Use the wallet control in the header.');
    const failed = offersMarkup('Offer book read failed.', connect);
    expect(failed).toContain('Try again');
    expect(failed).not.toContain('Connect wallet');
  });
  it('displays zero only for an available book', () => {
    expect(offersMarkup('')).toContain('0 offers');
    expect(offersMarkup('')).toContain('No offers for this pair yet');
    for (const error of [P2P_WALLET_REQUIRED_MESSAGE, 'Offer book read failed.']) {
      const markup = offersMarkup(error, vi.fn());
      expect(markup).not.toContain('0 offers');
      expect(markup).not.toContain('No offers for this pair yet');
    }
  });
});
