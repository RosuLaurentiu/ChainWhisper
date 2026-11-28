import {
  Check, ChevronRight, CircleHelp, Cloud, Copy, KeyRound, LockKeyhole, LockKeyholeOpen, Smartphone, Wallet
} from 'lucide-react';
import { useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import WalletHeaderPanel from '../components/WalletHeaderPanel';
import {
  getProviderErrorMessage,
  type InjectedWalletOption
} from '../../../lib/appShared';
import type { WalletAesHealthState } from '../../../lib/cotiAesUnlock';
import {
  buildMetaMaskMobileDeepLink,
  filterAllowedBrowserWalletOptions,
  getPreferredInjectedWalletOption,
  isMobileBrowserUserAgent,
  orderInjectedWalletOptions
} from '../../../lib/walletOptions';
import type { BrowserWalletSession } from './useWalletOnboarding';
import {
  CIPHERTRADE_WALLETCONNECT_WALLET_ID,
  isCipherTradeWalletConnectConfigured
} from '../../../lib/walletConnectMobile';
import type { ChatReadCursorCloudSyncStatus } from './useChatReadCursorCloudSync';
import { AppTooltip } from '../../../shared/ui/AppTooltip';

type BrowserWalletActivationOptions = {
  forceFreshPrivacy?: boolean;
  preparePrivacy?: boolean;
};

type UseChatWalletHeaderControlArgs = {
  activateBrowserWalletSession: (walletId?: string, options?: BrowserWalletActivationOptions) => Promise<unknown>;
  browserWalletSession: BrowserWalletSession | null;
  chatWalletMenuOpen: boolean;
  connectingMethod: 'metamask' | null;
  connectingWalletLabel: string;
  copyWithFeedback: (value: string, feedbackKey: string) => Promise<void>;
  currentInjectedWalletOption: InjectedWalletOption | null;
  disconnectWallet: () => Promise<void>;
  injectedWalletOptions: InjectedWalletOption[];
  isMobileLayout?: boolean;
  lastCopiedKey: string | null;
  /** The wallet uses another network than the App (CW-179). */
  networkMismatch?: boolean;
  /** The App network name, from the build. */
  networkName?: string;
  networkSwitching?: boolean;
  ownerAesReady: boolean;
  onAccountOnboarding?: () => Promise<void>;
  /** Help is in the wallet menu with and without a connection. */
  onOpenHelp?: () => void;
  /** Asks the wallet to use the App network. */
  onSwitchNetwork?: () => void;
  preferredBrowserWalletId: string;
  readCursorCloudConfigured?: boolean;
  readCursorCloudStatus?: ChatReadCursorCloudSyncStatus;
  onToggleReadCursorCloud?: () => Promise<void>;
  setChatWalletMenuOpen: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string>>;
  statusErrorMessage?: string;
  walletAesHealth?: WalletAesHealthState | null;
  walletAddress: string;
  utilityMenu?: ReactNode;
  utilityMenuBadgeCount?: number;
  utilityMenuWarning?: boolean;
};

type UseChatWalletHeaderControlResult = {
  chatPreferredBrowserWalletOption: InjectedWalletOption | null;
  chatWalletHeaderControl: ReactNode;
  unlockPrivacy: () => void;
};

// Chat shows wallet errors in its own error area. The other header pages have
// none, so the header shows them there.
export const getWalletHeaderStatusError = (activePage: string, error: string): string =>
  activePage === 'chat' ? '' : error.trim();

const formatHeaderAddress = (address: string, compact: boolean): string =>
  compact
    ? `${address.slice(0, 4)}\u2026${address.slice(-4)}`
    : `${address.slice(0, 6)}\u2026${address.slice(-4)}`;

export default function useChatWalletHeaderControl({
  activateBrowserWalletSession,
  browserWalletSession,
  chatWalletMenuOpen,
  connectingMethod,
  connectingWalletLabel,
  copyWithFeedback,
  currentInjectedWalletOption,
  disconnectWallet,
  injectedWalletOptions,
  isMobileLayout = false,
  lastCopiedKey,
  networkMismatch = false,
  networkName = 'the App network',
  networkSwitching = false,
  ownerAesReady,
  onAccountOnboarding,
  onOpenHelp,
  onSwitchNetwork,
  preferredBrowserWalletId,
  readCursorCloudConfigured = false,
  readCursorCloudStatus = 'unavailable',
  onToggleReadCursorCloud,
  setChatWalletMenuOpen,
  setError,
  statusErrorMessage = '',
  walletAesHealth,
  walletAddress,
  utilityMenu,
  utilityMenuBadgeCount = 0,
  utilityMenuWarning = false
}: UseChatWalletHeaderControlArgs): UseChatWalletHeaderControlResult {
  const allowedWallets = useMemo(
    () => filterAllowedBrowserWalletOptions(injectedWalletOptions),
    [injectedWalletOptions]
  );
  const chatPreferredBrowserWalletOption = useMemo(
    () => getPreferredInjectedWalletOption(allowedWallets, preferredBrowserWalletId, 'selected'),
    [allowedWallets, preferredBrowserWalletId]
  );
  const orderedWallets = useMemo(
    () => orderInjectedWalletOptions(
      allowedWallets,
      currentInjectedWalletOption?.id ?? preferredBrowserWalletId,
      'selected'
    ),
    [allowedWallets, currentInjectedWalletOption?.id, preferredBrowserWalletId]
  );
  const [unlockRequested, setUnlockRequested] = useState(false);
  const walletConnectingDesignQa = import.meta.env.DEV && typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('walletQa') === 'connecting';
  const privacyLockedDesignQa = import.meta.env.DEV && typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('privacyQa') === 'locked';
  const connected = Boolean(walletAddress) || walletConnectingDesignQa || privacyLockedDesignQa;
  const displayAddress = walletAddress || '0x5dfc00000000000000000000000000000000979d';
  const privacyUnlockingDesignQa = import.meta.env.DEV && typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('privacyQa') === 'unlocking';
  const busy = connectingMethod !== null || walletConnectingDesignQa;
  const unlocking = connected && (unlockRequested || privacyUnlockingDesignQa);
  const copyKey = connected ? `wallet-address:${displayAddress.toLowerCase()}` : '';
  const copied = Boolean(copyKey && lastCopiedKey === copyKey);
  const privacyNeedsRepair =
    walletAesHealth?.status === 'repair-needed' || walletAesHealth?.status === 'key-mismatch';
  const statusLabel = privacyUnlockingDesignQa && connected
    ? 'Unlocking privacy...'
    : !connected
    ? ''
    : privacyNeedsRepair
      ? 'Privacy needs repair'
      : ownerAesReady
        ? 'Privacy ready'
        : 'Privacy locked';
  const visibleStatusError =
    statusErrorMessage.trim() && (!connected || !ownerAesReady || privacyNeedsRepair || networkMismatch) ? statusErrorMessage.trim() : '';
  const statusTone = !connected ? 'muted' : ownerAesReady && !privacyNeedsRepair ? 'ready' : 'locked';
  const preferredLabel =
    currentInjectedWalletOption?.label ??
    browserWalletSession?.walletLabel ??
    chatPreferredBrowserWalletOption?.label ??
    'wallet';
  const connectingLabel = connectingWalletLabel || (walletConnectingDesignQa ? 'MetaMask' : preferredLabel);

  const connectWallet = (walletId?: string, forceFreshPrivacy = false): void => {
    setError('');
    void activateBrowserWalletSession(walletId, {
      forceFreshPrivacy,
      preparePrivacy: true
    }).catch((error) => {
      setError(getProviderErrorMessage(error, 'Wallet connection was not completed.'));
    });
  };
  const unlockPrivacy = (): void => {
    setError('');
    setUnlockRequested(true);
    void activateBrowserWalletSession(currentInjectedWalletOption?.id ?? browserWalletSession?.walletId, {
      forceFreshPrivacy: privacyNeedsRepair,
      preparePrivacy: true
    }).catch((error) => {
      setError(getProviderErrorMessage(error, 'Wallet connection was not completed.'));
    }).finally(() => setUnlockRequested(false));
  };

  const showMobileOpen = !connected && orderedWallets.length === 0 &&
    (isMobileLayout || isMobileBrowserUserAgent());
  const compactWalletLabel = busy || isMobileLayout || isMobileBrowserUserAgent();
  const cipherTradeWalletConnectConfigured = isCipherTradeWalletConnectConfigured();
  const cipherTradeWalletConnectActive =
    connected && browserWalletSession?.walletId === CIPHERTRADE_WALLETCONNECT_WALLET_ID;
  const readCursorCloudBusy =
    readCursorCloudStatus === 'restoring' || readCursorCloudStatus === 'authorizing';
  const readCursorCloudReady = readCursorCloudStatus === 'ready';
  const readCursorCloudLabel = readCursorCloudBusy
    ? 'Read-status sync working...'
    : readCursorCloudReady
      ? 'Disable and delete synced read status'
      : readCursorCloudStatus === 'authorization-required'
        ? 'Resume cross-device read status'
        : 'Enable cross-device read status';
  const cipherTradeMenuLabel = cipherTradeWalletConnectActive
    ? 'CipherTrade Mobile ready'
    : cipherTradeWalletConnectConfigured
      ? 'Connect CipherTrade Mobile'
      : 'CipherTrade Mobile setup needed';
  const walletDisplayName = preferredLabel === 'wallet' ? 'Wallet' : preferredLabel;
  const privacyState = unlocking
    ? 'Unlocking…'
    : privacyNeedsRepair
      ? 'Needs repair'
      : ownerAesReady
        ? 'Ready'
        : 'Locked';
  const chatWalletHeaderControl = (
    <WalletHeaderPanel
      busy={busy && !unlocking}
      primaryButtonClassName={
        connected
          ? copied
            ? 'connect-btn wallet-inline-btn wallet-primary-action p2p-wallet-address copied'
            : 'connect-btn wallet-inline-btn wallet-primary-action p2p-wallet-address'
          : 'connect-btn wallet-inline-btn wallet-primary-action'
      }
      primaryButtonLabel={
        busy && !unlocking
          ? compactWalletLabel
            ? 'Connecting…'
            : `Connecting ${connectingWalletLabel || preferredLabel}...`
          : connected
            ? formatHeaderAddress(displayAddress, compactWalletLabel)
            : compactWalletLabel
              ? 'Connect'
              : 'Connect wallet'
      }
      primaryButtonTitle={
        busy && !unlocking
          ? `Connecting to ${connectingLabel}`
          : connected
          ? copied
            ? `Wallet address copied (${displayAddress})`
            : `Copy wallet address (${displayAddress})`
          : 'Connect MetaMask or CipherTrade'
      }
      primaryDisabled={busy}
      onPrimaryAction={() => {
        if (connected) {
          void copyWithFeedback(displayAddress, copyKey);
          return;
        }
        connectWallet(chatPreferredBrowserWalletOption?.id);
      }}
      modeLabel={connected ? preferredLabel : ''}
      statusLabel={statusLabel}
      statusMessage={visibleStatusError}
      onDismissStatusMessage={() => setError('')}
      statusTone={statusTone}
      statusActionLabel={connected && (!ownerAesReady || privacyNeedsRepair) ? 'Unlock privacy' : undefined}
      statusActionTitle={connected && (!ownerAesReady || privacyNeedsRepair)
        ? `Unlock privacy with ${preferredLabel}`
        : undefined}
      statusActionShortLabel={privacyNeedsRepair ? 'Repair' : 'Unlock'}
      statusBusyLabel={unlocking ? 'Unlocking…' : undefined}
      statusActionDisabled={busy}
      onStatusAction={connected && (!ownerAesReady || privacyNeedsRepair)
        ? unlockPrivacy
        : undefined}
      networkAction={connected && networkMismatch && onSwitchNetwork
        ? {
            label: 'Wrong network',
            title: `Switch your wallet to ${networkName}`,
            busy: networkSwitching,
            onSwitch: onSwitchNetwork
          }
        : undefined}
      menuOpen={chatWalletMenuOpen}
      menuBadgeCount={utilityMenuBadgeCount}
      menuWarning={utilityMenuWarning}
      onToggleMenu={() => setChatWalletMenuOpen((open) => !open)}
      menuDisabled={busy}
      menu={
        connected ? <>
          <div className="wallet-utility-menu wallet-account-menu">
            <header className="wallet-utility-heading wallet-account-heading">
              <div className="wallet-account-identity">
                <strong>{walletDisplayName}</strong>
                <small>{formatHeaderAddress(displayAddress, false)}</small>
              </div>
              <button
                type="button"
                className={copied ? 'wallet-utility-action copied' : 'wallet-utility-action'}
                role="menuitem"
                aria-label={copied ? 'Wallet address copied' : 'Copy wallet address'}
                onClick={() => { void copyWithFeedback(displayAddress, copyKey); }}
              >
                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </header>
            <section className="wallet-utility-section">
              <div className="wallet-utility-row wallet-utility-privacy-row">
                {ownerAesReady && !privacyNeedsRepair
                  ? <LockKeyholeOpen size={17} aria-hidden="true" />
                  : <LockKeyhole size={17} aria-hidden="true" />}
                <span><strong>Privacy</strong><small>Private balances and messages</small></span>
                {!unlocking && (!ownerAesReady || privacyNeedsRepair) ? (
                  <button
                    type="button"
                    className="wallet-utility-action primary"
                    role="menuitem"
                    disabled={busy}
                    aria-label={`${privacyNeedsRepair ? 'Repair' : 'Unlock'} privacy with ${preferredLabel}`}
                    onClick={() => {
                      setChatWalletMenuOpen(false);
                      unlockPrivacy();
                    }}
                  >
                    {privacyNeedsRepair ? 'Repair' : 'Unlock'}
                  </button>
                ) : (
                  <span className={ownerAesReady && !unlocking ? 'wallet-utility-value' : 'wallet-utility-value pending'}>
                    <i aria-hidden="true" />{privacyState}
                  </span>
                )}
              </div>
              {onAccountOnboarding && !ownerAesReady && !privacyNeedsRepair ? (
                <button
                  type="button"
                  className="wallet-utility-row wallet-utility-plain-row"
                  role="menuitem"
                  disabled={busy}
                  onClick={() => {
                    setChatWalletMenuOpen(false);
                    setError('');
                    void onAccountOnboarding().catch((error) => {
                      setError(getProviderErrorMessage(error, 'Account Onboarding did not complete.'));
                    });
                  }}
                >
                  <KeyRound size={17} aria-hidden="true" />
                  <span>
                    <strong>Retrieve key with Account Onboarding</strong>
                    <small>May require a signature and a network transaction. The key stays in this tab.</small>
                  </span>
                </button>
              ) : null}
            </section>
          </div>
          {utilityMenu}
          {readCursorCloudConfigured && onToggleReadCursorCloud ? (
            <div className="wallet-utility-menu">
              <section className="wallet-utility-section">
                <AppTooltip text={readCursorCloudReady
                    ? 'Delete this wallet\'s synced read cursors and sign this device out. Messages and encryption keys were never stored.'
                    : 'Sync only finalized message IDs and block anchors. Messages and encryption keys stay out of Supabase.'}>
                  <button
                    type="button"
                    className={readCursorCloudReady ? 'wallet-utility-row wallet-utility-plain-row active' : 'wallet-utility-row wallet-utility-plain-row'}
                    onClick={() => {
                      setChatWalletMenuOpen(false);
                      setError('');
                      void onToggleReadCursorCloud().catch((cause) => {
                        setError(getProviderErrorMessage(
                          cause,
                          'Cross-device read-status preference was not changed.'
                        ));
                      });
                    }}
                    disabled={busy || readCursorCloudBusy}
                    role="menuitem"
                    aria-pressed={readCursorCloudReady}
                  >
                    <Cloud size={17} aria-hidden="true" />
                    <span><strong>{readCursorCloudLabel}</strong><small>Chat privacy</small></span>
                  </button>
                </AppTooltip>
              </section>
            </div>
          ) : null}
          <button
            type="button"
            className="p2p-wallet-action danger p2p-wallet-disconnect-action"
            onClick={() => {
              setChatWalletMenuOpen(false);
              void disconnectWallet();
            }}
            disabled={busy}
            role="menuitem"
          >
            Disconnect
          </button>
        </> : <>
          {/* The same panel, heading and rows as the connected wallet utilities menu (CW-167). */}
          <div className="wallet-utility-menu wallet-connect-menu">
            <header className="wallet-utility-heading">
              <strong>Connect a wallet</strong>
              <span className="wallet-utility-heading-idle"><i aria-hidden="true" />Not connected</span>
            </header>
            {orderedWallets.map((option) => {
              const active = connected && currentInjectedWalletOption?.id === option.id;
              const label = active
                ? ownerAesReady && !privacyNeedsRepair
                  ? `${option.label} ready`
                  : `Unlock ${option.label} privacy`
                : `Connect ${option.label}`;
              return (
                <button
                  key={option.id}
                  type="button"
                  className="wallet-utility-row"
                  onClick={() => {
                    setChatWalletMenuOpen(false);
                    if (!active || !ownerAesReady || privacyNeedsRepair) {
                      connectWallet(option.id, active && privacyNeedsRepair);
                    }
                  }}
                  disabled={busy}
                  role="menuitem"
                  aria-label={label}
                >
                  <Wallet size={17} aria-hidden="true" />
                  <span><strong>{label}</strong><small>Browser wallet</small></span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              );
            })}
            <AppTooltip text={
                cipherTradeWalletConnectConfigured
                  ? 'Scan a WalletConnect QR code with CipherTrade Mobile'
                  : 'Set VITE_WALLETCONNECT_PROJECT_ID to enable CipherTrade Mobile'
              }>
              <button
                type="button"
                className="wallet-utility-row"
                onClick={() => {
                  setChatWalletMenuOpen(false);
                  connectWallet(CIPHERTRADE_WALLETCONNECT_WALLET_ID);
                }}
                disabled={busy || !cipherTradeWalletConnectConfigured || cipherTradeWalletConnectActive}
                role="menuitem"
                aria-label={cipherTradeMenuLabel}
              >
                <Smartphone size={17} aria-hidden="true" />
                <span>
                  <strong>{cipherTradeMenuLabel}</strong>
                  <small>{cipherTradeWalletConnectConfigured ? 'WalletConnect QR code' : 'WalletConnect is not set up'}</small>
                </span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </AppTooltip>
            {orderedWallets.length === 0 ? (
              <button
                type="button"
                className="wallet-utility-row"
                onClick={() => {
                  if (showMobileOpen) window.location.href = buildMetaMaskMobileDeepLink();
                }}
                disabled={!showMobileOpen}
                role="menuitem"
                aria-label={showMobileOpen ? 'Open MetaMask Mobile' : 'MetaMask or CipherTrade not detected'}
              >
                <Wallet size={17} aria-hidden="true" />
                <span>
                  <strong>{showMobileOpen ? 'Open MetaMask Mobile' : 'MetaMask or CipherTrade not detected'}</strong>
                  <small>{showMobileOpen ? 'Opens this page in the MetaMask app' : 'Install a wallet, then reload this page'}</small>
                </span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            ) : null}
            {onOpenHelp ? (
              <button type="button" className="wallet-utility-row wallet-utility-help" onClick={onOpenHelp} role="menuitem">
                <CircleHelp size={17} aria-hidden="true" />
                <span><strong>Help</strong></span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </>
      }
    />
  );

  return {
    chatPreferredBrowserWalletOption,
    chatWalletHeaderControl,
    unlockPrivacy
  };
}
