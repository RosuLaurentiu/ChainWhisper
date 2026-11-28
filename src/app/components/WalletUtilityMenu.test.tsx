import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import WalletUtilityMenu from './WalletUtilityMenu';

describe('Wallet utility sound switch', () => {
  it.each([true, false])('keeps only the sound control on the track when enabled=%s', soundEnabled => {
    const noop = vi.fn();
    const markup = renderToStaticMarkup(<WalletUtilityMenu activeNetworkId="coti-testnet" networkSelectionLocked={false}
      walletChainId={7082400} networkSwitching={false} onSelectNetwork={noop} notifications={[]} unreadCount={0}
      soundEnabled={soundEnabled} onToggleSound={noop} onOpenNotification={noop} onMarkAllRead={noop}
      onClearNotifications={noop} onOpenHelp={noop} />);
    expect(markup.match(/wallet-utility-sound-track/g)).toHaveLength(1);
    expect(markup).toContain('<small>Connected</small>');
    expect(markup).toContain(`role="switch" aria-checked="${soundEnabled}"`);
    expect(noop).not.toHaveBeenCalled();
  });
  it('lists only networks that the user can select and does not open with no choice (CW-179)', () => {
    const noop = vi.fn();
    const render = (locked: boolean, walletChainId: number, onSwitch?: () => void) => renderToStaticMarkup(
      <WalletUtilityMenu activeNetworkId="coti-testnet" networkSelectionLocked={locked}
        walletChainId={walletChainId} networkSwitching={false} onSelectNetwork={noop} notifications={[]} unreadCount={0}
        soundEnabled onToggleSound={noop} onOpenNotification={noop} onMarkAllRead={noop}
        onClearNotifications={noop} onOpenHelp={noop} onSwitchWalletNetwork={onSwitch} />);

    const locked = render(true, 7082400);
    expect(locked).toContain('class="wallet-utility-row wallet-utility-static-row"');
    expect(locked).not.toContain('aria-expanded="false" role="menuitem"><svg');
    expect(locked).not.toContain('Wallet utilities');
    expect(locked).not.toContain('Coming soon');

    const open = render(false, 7082400);
    expect(open).toContain('wallet-utility-expand');
    expect(open).not.toContain('wallet-utility-static-row');

    const mismatch = render(true, 1, noop);
    expect(mismatch).toContain('<small>Switch required</small>');
    expect(mismatch).toContain('<strong>Switch wallet network</strong>');
    expect(mismatch).toContain('The App asks your wallet to use COTI Testnet.');
    expect(render(true, 7082400, noop)).not.toContain('Switch wallet network');
    expect(noop).not.toHaveBeenCalled();
  });
  it('gives the Token approvals row an icon, like the other rows', () => {
    const noop = vi.fn();
    const markup = renderToStaticMarkup(<WalletUtilityMenu activeNetworkId="coti-testnet" networkSelectionLocked={false}
      walletChainId={7082400} networkSwitching={false} onSelectNetwork={noop} notifications={[]} unreadCount={0}
      soundEnabled onToggleSound={noop} onOpenNotification={noop} onMarkAllRead={noop}
      onClearNotifications={noop} onOpenHelp={noop} onOpenApprovals={noop} />);
    const start = markup.lastIndexOf('<button', markup.indexOf('Token approvals'));
    const row = markup.slice(start, markup.indexOf('</button>', start));
    expect(row).toContain('Token approvals');
    expect(row).toMatch(/^<button type="button" class="wallet-utility-row" role="menuitem"><svg/);
    expect(row.match(/<svg/g)).toHaveLength(2);
  });
});
