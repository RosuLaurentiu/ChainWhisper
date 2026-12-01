import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import TokenSwapPage, { type TokenSwapPageProps } from './TokenSwapPage';
import { PRIVACY_TOKEN_PAIRS } from '../../../lib/privacyPortal';

vi.mock('../../../lib/appShared', async importOriginal => ({
  ...await importOriginal<typeof import('../../../lib/appShared')>(),
  COTI_NETWORK: { chainIdDecimal: 7082400, blockExplorerUrl: 'https://testnet.cotiscan.io' }
}));

const props: TokenSwapPageProps = {
  pairs: PRIVACY_TOKEN_PAIRS, selectedPair: PRIVACY_TOKEN_PAIRS[0], onPairChange: () => {},
  tokenSearch: '', onTokenSearchChange: () => {}, privacyDirection: 'public-to-private',
  onPrivacyDirectionChange: () => {}, amountInput: '', onAmountInputChange: () => {}, onMaxAmount: () => {},
  metrics: null, quote: null, loading: false, actionStage: null,
  walletAddress: '0x1111111111111111111111111111111111111111', onCotiNetwork: true,
  hasAesReady: true, canConvert: true, buttonLabel: 'Convert', onConvert: async () => {},
  onRefresh: () => {}, statusMessage: '', error: ''
};

describe('official bridge on the Testnet App', () => {
  it('uses the bridge chain for its explorer destination', () => {
    const html = renderToStaticMarkup(<TokenSwapPage {...props} />);
    expect(html).toContain(`https://mainnet.cotiscan.io/address/${props.selectedPair.bridgeAddress}#code`);
    expect(html).not.toContain(`https://testnet.cotiscan.io/address/${props.selectedPair.bridgeAddress}`);
  });

  it('keeps unsupported-network guidance consistent and prevents futile actions', () => {
    const html = renderToStaticMarkup(<TokenSwapPage {...props} error="Switch to COTI Mainnet and try again." />);
    expect(html).toContain('Bridge unavailable on this network');
    expect(html).not.toContain('Switch to COTI Mainnet and try again.');
    expect(html).not.toContain('>Retry</button>');
    expect(html).toMatch(/disabled=""[^>]*>Max<\/button>/);
    expect(html).toMatch(/disabled=""[^>]*>Unavailable on this network<\/button>/);
  });
});

describe('Privacy Portal panel (CW-199)', () => {
  const onBridgeNetwork: TokenSwapPageProps = {
    ...props,
    selectedPair: { ...props.selectedPair, chainId: 7082400 } as unknown as TokenSwapPageProps['selectedPair']
  };

  it('names the selected pair and offers Connect wallet when no wallet is connected', () => {
    const html = renderToStaticMarkup(<TokenSwapPage {...props} walletAddress="" onConnectWallet={() => {}} />);
    const pair = `${props.selectedPair.publicToken.symbol} / ${props.selectedPair.privateToken.symbol}`;
    expect(html).toContain(`<h2 id="privacy-connection-title">${pair}</h2>`);
    expect(html).toContain('>Connect wallet</button>');
    expect(html).toContain('Connect a wallet to view balances and convert.');
    expect(renderToStaticMarkup(<TokenSwapPage {...props} walletAddress="" />))
      .toContain('Connect a wallet in the header to view balances and convert.');
  });

  it('shows the lock message once and nothing when privacy is unlocked', () => {
    const locked = renderToStaticMarkup(<TokenSwapPage {...onBridgeNetwork} hasAesReady={false} />);
    expect(locked.match(/Privacy locked/g)).toHaveLength(1);
    expect(locked).toContain('Unlock privacy to view private balances.');
    const unlocked = renderToStaticMarkup(<TokenSwapPage {...onBridgeNetwork} />);
    expect(unlocked).toContain('class="privacy-status-line" role="status" aria-live="polite"></div>');
    expect(unlocked).not.toContain('Privacy unlocked');
  });

  it('shows the bridge state in the bridge row only', () => {
    const html = renderToStaticMarkup(<TokenSwapPage {...onBridgeNetwork} />);
    expect(html.match(/Official COTI bridge/g)).toHaveLength(1);
    expect(html).toContain('<em>Unavailable</em>');
    expect(html).not.toContain('privacy-readiness');
  });

  it('lists every pair without a search field', () => {
    const html = renderToStaticMarkup(<TokenSwapPage {...props} />);
    expect(html).not.toContain('type="search"');
    for (const pair of props.pairs) expect(html).toContain(`${pair.publicToken.symbol} / ${pair.privateToken.symbol}`);
  });
});
