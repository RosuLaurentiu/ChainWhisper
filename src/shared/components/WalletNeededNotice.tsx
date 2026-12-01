import { Wallet } from 'lucide-react';
import './PrivacyLockedNotice.css';

// CW-230: one "wallet needed" state for every page and list. It has the layout of PrivacyLockedNotice
// (icon, one sentence, one action) and no hooks, so a list can render it in any branch.
export default function WalletNeededNotice({ message, onConnect, onHelp, page = false }: {
  message: string;
  /** Starts the wallet connection. Without it the sentence points to the header control. */
  onConnect?: () => unknown;
  onHelp?: () => void;
  /** A whole page that needs a wallet (Chat, Privacy Portal) shows the row centred in its empty area. */
  page?: boolean;
}) {
  return (
    <div className={`privacy-locked-notice wallet-needed-notice${page ? ' wallet-needed-notice-page' : ''}`} role="status">
      <Wallet size={16} aria-hidden="true" />
      <p>{message}{onConnect ? null : ' Use the wallet control in the header.'}</p>
      {onHelp ? <button type="button" className="wallet-needed-notice-help" onClick={onHelp}>Get help</button> : null}
      {onConnect ? (
        <button
          type="button"
          onClick={() => { try { void Promise.resolve(onConnect()).catch(() => undefined); } catch { /* shown by the wallet */ } }}
        >
          Connect wallet
        </button>
      ) : null}
    </div>
  );
}
