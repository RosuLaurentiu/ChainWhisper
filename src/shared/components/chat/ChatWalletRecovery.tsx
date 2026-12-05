import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import {
  readChatWalletRecoveryHashes, readChatWalletStartStatus, subscribeChatWalletStart,
  type ChatWalletRecovery as Recovery, type ChatWalletRecoveryResult
} from '../../../lib/chatSubmittedTransaction';

const resultMessage: Record<ChatWalletRecoveryResult, string> = {
  confirmed: 'The transaction confirmed. Your message will appear in chat history.',
  reverted: 'The transaction reverted. The saved hold was cleared.',
  pending: 'COTI has not verified this transaction yet. The hold stays in place.',
  different: 'This transaction does not match the saved message. Check the hash in your wallet activity.',
  'no-record': 'This conversation has no unresolved wallet request.'
};
const recoveryRetryDelays = [5_000, 15_000, 30_000];

export default function ChatWalletRecovery({ recovery }: { recovery: Recovery }) {
  const status = useSyncExternalStore(subscribeChatWalletStart,
    () => readChatWalletStartStatus(recovery.scope), () => null);
  const hashes = useSyncExternalStore(subscribeChatWalletStart,
    () => readChatWalletRecoveryHashes(recovery.scope, recovery.messages).join(','), () => '');
  const [hash, setHash] = useState('');
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [checkCount, setCheckCount] = useState(0);
  const checkReceipt = useRef(recovery.check);
  checkReceipt.current = recovery.check;
  useEffect(() => {
    if (status !== 'checkable' || checking || !hashes) return;
    let active = true;
    let retry = 0;
    let timer: number | undefined;
    const check = async () => {
      let pending = false;
      for (const candidate of hashes.split(',')) {
        const result = await checkReceipt.current(candidate).catch(() => 'pending');
        if (!active) return;
        if (result === 'reverted') setFeedback(resultMessage.reverted);
        if (result === 'confirmed' || result === 'reverted' || result === 'no-record') return;
        pending ||= result === 'pending';
      }
      if (pending && retry < recoveryRetryDelays.length) {
        timer = window.setTimeout(() => { void check(); }, recoveryRetryDelays[retry++]);
      }
    };
    void check();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [checkCount, checking, hashes, status]);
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
          <p>Chat checks saved requests and confirmed message history automatically. The request stays saved while it’s unverified.</p>
          <button type="button" className="ghost" disabled={checking || !hashes} onClick={() => {
            setFeedback('');
            setCheckCount(count => count + 1);
          }}>Check again</button>
          <details>
            <summary>Use a transaction hash</summary>
            <form onSubmit={check}>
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
        </details>
      ) : status === 'earlier-record' ? (
        <div role="status">An earlier wallet request is unresolved. Check your chat history for the message.</div>
      ) : null}
      {feedback && <div role="status">{feedback}</div>}
    </div>
  );
}
