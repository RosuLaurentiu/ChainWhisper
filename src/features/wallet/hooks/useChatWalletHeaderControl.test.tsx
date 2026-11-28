import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import useChatWalletHeaderControl, { getWalletHeaderStatusError } from './useChatWalletHeaderControl';

const OWNER = '0x1000000000000000000000000000000000000001';
const provider = { request: vi.fn() };

const renderControl = ({
  connecting = false,
  configured,
  status,
  connected = true,
  ownerAesReady = true,
  onAccountOnboarding,
  statusErrorMessage,
  menuOpen = true,
  networkMismatch = false,
  onOpenHelp,
  search = ''
}: {
  connecting?: boolean;
  configured: boolean;
  status: 'disabled' | 'ready';
  connected?: boolean;
  ownerAesReady?: boolean;
  onAccountOnboarding?: () => Promise<void>;
  statusErrorMessage?: string;
  menuOpen?: boolean;
  networkMismatch?: boolean;
  onOpenHelp?: () => void;
  search?: string;
}) => {
  const Component = () => {
    const { chatWalletHeaderControl } = useChatWalletHeaderControl({
      activateBrowserWalletSession: vi.fn(),
      browserWalletSession: connected
        ? {
            address: OWNER,
            chainId: 7_082_400,
            provider,
            source: 'injected',
            walletId: 'metamask',
            walletLabel: 'MetaMask'
          }
        : null,
      chatWalletMenuOpen: menuOpen,
      connectingMethod: connecting ? 'metamask' : null,
      connectingWalletLabel: connecting ? 'MetaMask' : '',
      copyWithFeedback: vi.fn(),
      currentInjectedWalletOption: null,
      disconnectWallet: vi.fn(),
      injectedWalletOptions: [],
      lastCopiedKey: null,
      networkMismatch,
      networkName: 'COTI Mainnet',
      onOpenHelp,
      onSwitchNetwork: vi.fn(),
      onToggleReadCursorCloud: vi.fn(),
      ownerAesReady,
      onAccountOnboarding,
      preferredBrowserWalletId: 'metamask',
      readCursorCloudConfigured: configured,
      readCursorCloudStatus: status,
      setChatWalletMenuOpen: vi.fn(),
      setError: vi.fn(),
      statusErrorMessage,
      walletAddress: connected ? OWNER : ''
    });
    return chatWalletHeaderControl;
  };
  // The design-QA states read the page address. They exist in development builds only.
  if (search) vi.stubGlobal('window', { location: { search } });
  try {
    return renderToStaticMarkup(createElement(Component));
  } finally {
    if (search) vi.unstubAllGlobals();
  }
};

describe('useChatWalletHeaderControl cross-device read status', () => {
  it('keeps address, privacy status, and wallet details as three adjacent controls', () => {
    const markup = renderControl({ configured: false, status: 'disabled' });

    expect(markup).toContain(`aria-label="Copy wallet address (${OWNER})"`);
    expect(markup).toContain('0x1000\u20260001');
    expect(markup).toContain('class="p2p-wallet-privacy-direct p2p-wallet-privacy-ready"');
    expect(markup).toContain('aria-label="Privacy ready"');
    expect(markup).toContain('aria-label="Close Wallet menu"');
    expect(markup).toContain('wallet-header-panel-connected');
  });

  it('does not repeat the disconnected state beside the connect action', () => {
    const markup = renderControl({ configured: false, status: 'disabled', connected: false });

    expect(markup).toContain('Connect wallet');
    expect(markup).not.toContain('Wallet disconnected');
  });

  it('keeps the connecting state compact and exposes the wallet name accessibly', () => {
    const markup = renderControl({ configured: false, status: 'disabled', connecting: true });

    expect(markup).toContain('Connecting');
    expect(markup).toContain('aria-label="Connecting to MetaMask"');
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('p2p-wallet-primary-spinner');
    expect(markup).not.toContain('Connecting MetaMask');
  });

  it('shows the explicit privacy-preserving opt-in only when configured', () => {
    const enabled = renderControl({ configured: true, status: 'disabled' });
    expect(enabled).toContain('Enable cross-device read status');
    expect(enabled).toContain('Messages and encryption keys stay out of Supabase.');
    expect(enabled).toContain('aria-pressed="false"');

    expect(renderControl({ configured: false, status: 'disabled' }))
      .not.toContain('cross-device read status');
  });

  it('renders a clear destructive opt-out for an active session', () => {
    const markup = renderControl({ configured: true, status: 'ready' });
    expect(markup).toContain('Disable and delete synced read status');
    expect(markup).toContain('Delete this wallet&#x27;s synced read cursors');
    expect(markup).toContain('aria-pressed="true"');
  });
});

describe('useChatWalletHeaderControl states and menu content (CW-179)', () => {
  const base = { configured: false, status: 'disabled' as const };

  it('shows locked privacy with a word and an action, and ready privacy as its own state', () => {
    const locked = renderControl({ ...base, ownerAesReady: false });
    expect(locked).toContain('wallet-header-panel-labelled');
    expect(locked).toContain('class="p2p-wallet-privacy-direct p2p-wallet-privacy-locked"');
    expect(locked).toContain('<span class="p2p-wallet-state-label">Unlock</span>');
    expect(locked).toContain('aria-label="Unlock privacy with MetaMask"');

    const ready = renderControl(base);
    expect(ready).not.toContain('wallet-header-panel-labelled');
    expect(ready).not.toContain('p2p-wallet-state-label');
    expect(ready).toContain('class="p2p-wallet-privacy-direct p2p-wallet-privacy-ready"');
  });

  it('shows the unlocking state with a spinner and keeps the address in view', () => {
    const markup = renderControl({ ...base, ownerAesReady: false, search: '?privacyQa=unlocking' });
    expect(markup).toContain('is-state-busy');
    expect(markup).toContain('<span class="p2p-wallet-state-label">Unlocking…</span>');
    expect(markup).toContain('aria-label="Unlocking…"');
    expect(markup).toContain('0x1000\u20260001');
    expect(markup).not.toContain('Connecting');
  });

  it('names a wrong network in the control and offers the switch', () => {
    const markup = renderControl({ ...base, networkMismatch: true });
    expect(markup).toContain('class="p2p-wallet-privacy-direct p2p-wallet-state-network"');
    expect(markup).toContain('<span class="p2p-wallet-state-label">Wrong network</span>');
    expect(markup).toContain('aria-label="Wrong network. Switch your wallet to COTI Mainnet"');
    expect(renderControl(base)).not.toContain('Wrong network');
  });

  it('starts the connected menu with the wallet, the address and a copy action, then one Privacy row', () => {
    const markup = renderControl({ ...base, ownerAesReady: false });
    const menu = markup.slice(markup.indexOf('role="menu"'));
    expect(menu.indexOf('MetaMask')).toBeLessThan(menu.indexOf('Privacy'));
    expect(menu).toContain('<strong>MetaMask</strong><small>0x1000\u20260001</small>');
    expect(menu).toContain('aria-label="Copy wallet address"');
    expect(menu.match(/<strong>Privacy<\/strong>/g)).toHaveLength(1);
    expect(menu).toContain('class="wallet-utility-action primary"');
    expect(menu).not.toContain('Wallet utilities');

    const ready = renderControl(base);
    expect(ready.slice(ready.indexOf('role="menu"'))).toContain('</i>Ready</span>');
  });

  it('keeps Help in the menu without a connection', () => {
    const markup = renderControl({ ...base, connected: false, onOpenHelp: vi.fn() });
    expect(markup).toContain('Connect a wallet');
    expect(markup).toContain('<strong>Help</strong>');
    expect(renderControl({ ...base, connected: false })).not.toContain('<strong>Help</strong>');
  });
});

describe('useChatWalletHeaderControl unlock errors', () => {
  const message = 'COTI Snap has no AES key for this wallet on COTI Testnet on this device.';

  it('offers account onboarding to an eligible locked wallet and explains the wallet prompts', () => {
    const props = { configured: false, status: 'disabled' as const, onAccountOnboarding: vi.fn() };
    const locked = renderControl({ ...props, ownerAesReady: false });
    expect(locked).toContain('Retrieve key with Account Onboarding');
    expect(locked).toContain('May require a signature and a network transaction. The key stays in this tab.');
    // The menu wording stays correct at full release: it does not name a test network.
    expect(locked).not.toMatch(/testnet/i);
    expect(renderControl(props)).not.toContain('Retrieve key with Account Onboarding');
  });

  it('shows the header unlock error as an alert while privacy is locked', () => {
    const markup = renderControl({
      configured: false,
      status: 'disabled',
      ownerAesReady: false,
      statusErrorMessage: message,
      menuOpen: false
    });

    expect(markup).toContain('role="alert"');
    expect(markup).toContain(message);
    expect(markup).toContain('aria-label="Dismiss wallet message"');
  });

  it('shows a connection error while the wallet is disconnected', () => {
    const markup = renderControl({
      configured: false,
      status: 'disabled',
      connected: false,
      statusErrorMessage: 'Wallet connection was not completed.',
      menuOpen: false
    });

    expect(markup).toContain('Wallet connection was not completed.');
  });

  it('does not show an old unlock error after privacy is ready', () => {
    const markup = renderControl({ configured: false, status: 'disabled', statusErrorMessage: message, menuOpen: false });

    expect(markup).not.toContain(message);
    expect(markup).not.toContain('role="alert"');
  });

  it('shows header wallet errors on every header page except Chat, which has its own error area', () => {
    expect(getWalletHeaderStatusError('dex', message)).toBe(message);
    expect(getWalletHeaderStatusError('swap', message)).toBe(message);
    expect(getWalletHeaderStatusError('trades', message)).toBe(message);
    expect(getWalletHeaderStatusError('treasury', message)).toBe(message);
    expect(getWalletHeaderStatusError('chat', message)).toBe('');
  });

  it('hides the alert while the wallet menu is open in the same place', () => {
    const markup = renderControl({ configured: false, status: 'disabled', ownerAesReady: false, statusErrorMessage: message });

    expect(markup).not.toContain('role="alert"');
  });
});
