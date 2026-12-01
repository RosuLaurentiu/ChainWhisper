import WalletNeededNotice from '../../../shared/components/WalletNeededNotice';

type ChatReadinessStateProps = {
  error?: string;
  onOpenHelp: () => void;
  /** Starts the wallet connection. The button is not shown when the action is not available. */
  onConnectWallet?: () => void;
};

// CW-230: Chat uses the shared wallet-needed row, in the centre of the empty page.
export default function ChatReadinessState({ error = '', onOpenHelp, onConnectWallet }: ChatReadinessStateProps) {
  return (
    <section className="wallet-needed-page" aria-label="Wallet needed">
      <WalletNeededNotice page message="Connect your wallet to use Chat." onConnect={onConnectWallet} onHelp={onOpenHelp} />
      {error ? <p className="chat-readiness-error" role="alert">{error}</p> : null}
    </section>
  );
}
