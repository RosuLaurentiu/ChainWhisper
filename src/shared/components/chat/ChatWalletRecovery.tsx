import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import {
  readChatWalletStartStatus, subscribeChatWalletStart,
  type ChatWalletRecovery as Recovery, type ChatWalletRecoveryResult
} from '../../../lib/chatSubmittedTransaction';

const resultMessage: Record<ChatWalletRecoveryResult, string> = {
  confirmed: 'The transaction confirmed. Your message will appear in chat history.',
  reverted: 'The transaction reverted. The saved hold was cleared.',
  pending: 'COTI has not verified this transaction yet. The hold stays in place.',
  different: 'This transaction does not match the saved message. Check the hash in your wallet activity.',
  'no-record': 'This conversation has no unresolved wallet request.'
};

export default function ChatWalletRecovery({ recovery }: { recovery: Recovery }) {
  const status = useSyncExternalStore(subscribeChatWalletStart,
    () => readChatWalletStartStatus(recovery.scope), () => null);
  const [hash, setHash] = useState('');
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState('');
  const checkedHistoryHash = useRef<string | undefined>(undefined);
  const { finalizedOutgoingHash } = recovery;
  useEffect(() => {
    if (status !== 'checkable' || checking || !finalizedOutgoingHash ||
        checkedHistoryHash.current === finalizedOutgoingHash) return;
    checkedHistoryHash.current = finalizedOutgoingHash;
    void recovery.check(finalizedOutgoingHash).catch(() => { /* Keep the manual receipt check available. */ });
  }, [checking, finalizedOutgoingHash, recovery, status]);
  if (!status && !feedback) return null;

  const check = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (checking) return;
    setChecking(true);
    setFeedback('');
    try {
      setFeedback(resultMessage[await recovery.check(hash)]);
    } catch {
      setFeedback('COTI could not verify the transaction. The hold stays in place.');
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="chat-compose-prompt-estimate warning chat-wallet-recovery">
      {status === 'checkable' ? (
        <details>
          <summary>Check a previous message</summary>
          <form onSubmit={check}>
            <p>Chat is waiting to verify an earlier send. If it appears in your wallet activity, paste its transaction hash below. This only checks the receipt.</p>
            <label>
              Transaction hash from your wallet activity
              <input autoComplete="off" spellCheck={false} value={hash} maxLength={70} onChange={(event) => {
                setHash(event.target.value);
                setFeedback('');
              }} />
            </label>
            <button type="submit" className="ghost" disabled={checking || !/^0x[0-9a-f]{64}$/iu.test(hash.trim())}>
              {checking ? 'Checking…' : 'Check transaction'}
            </button>
          </form>
        </details>
      ) : status === 'earlier-record' ? (
        <div role="status">An earlier wallet request is unresolved. Check your chat history for the message.</div>
      ) : null}
      {feedback && <div role="status">{feedback}</div>}
    </div>
  );
}
