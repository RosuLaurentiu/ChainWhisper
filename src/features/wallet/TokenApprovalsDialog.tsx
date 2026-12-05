import { useEffect, useMemo, useRef, useState } from 'react';
import type { SharedWalletSession } from '../../lib/walletSession';
import { resolveBrowserWalletPrivacyState } from '../../lib/walletSession';
import { STAGED_SHARED_HISTORY_DEX_CANDIDATE as candidate } from '../../lib/dexV2Deployment';
import { MAX_TOKEN_ALLOWANCE, type TokenApprovalMode } from '../../lib/tokenAllowance';
import { formatDexCandidateTokenAmount, parseDexCandidateTokenAmount } from '../../lib/currentDexDisplay';
import TradeActionConfirmModal from '../trading/components/TradeActionConfirmModal';
import TokenApprovalChoice from './TokenApprovalChoice';

type Sender = Awaited<ReturnType<NonNullable<NonNullable<SharedWalletSession['actions']>['getCurrentDexSubmissionCapability']>>>;
type Row = { token: string; symbol: string; allowance: bigint };
type Action = 'edit' | 'revoke';
type Selection = { scope: object; row: Row; action: Action };
const idleMessage = 'Review the DEX spending permission for each token.';
const format = (row: Row) => row.allowance === MAX_TOKEN_ALLOWANCE ? 'Unlimited' : formatDexCandidateTokenAmount(candidate, row.token, row.allowance);

export default function TokenApprovalsDialog({ session, onClose }: { session: SharedWalletSession; onClose: () => void }) {
  const privacy = resolveBrowserWalletPrivacyState({ browserWalletAddress: session.walletAddress,
    sessionOnboardInfo: session.sessionOnboardInfo, walletAesHealthByAddress: session.walletAesHealthByAddress });
  const scope = useMemo(() => ({}), [session.walletAddress, session.chainId, session.browserWalletId, session.browserProvider,
    session.sessionOnboardInfo, session.activeSignerSource, privacy.ownerAesKey, privacy.ownerAesReady]);
  const current = useRef(session); current.current = session;
  const currentScope = useRef(scope); currentScope.current = scope;
  const inFlight = useRef(false);
  const [rows, setRows] = useState<{ scope: object; values: Row[] }>();
  const [selection, setSelection] = useState<Selection>();
  const selected = selection?.scope === scope ? selection : undefined;
  const [amount, setAmount] = useState('');
  const [approvalMode, setApprovalMode] = useState<TokenApprovalMode>('exact');
  const select = (row: Row, action: Action) => {
    setAmount(row.allowance > 0n && row.allowance !== MAX_TOKEN_ALLOWANCE ? format(row) : '');
    setApprovalMode('exact');
    setSelection({ scope, row, action });
  };
  const [busy, setBusy] = useState(false);
  const [knownHash, setKnownHash] = useState('');
  const [held, setHeld] = useState(false);
  const [message, setMessage] = useState(idleMessage);
  const pending = useRef<{ attempt: Awaited<ReturnType<Sender['submitSharedPoolApproval']>>; action: Action } | undefined>(undefined);
  const sender = useRef<{scope:object;cap:Sender} | undefined>(undefined);
  useEffect(() => {
    setRows(undefined); setSelection(undefined); setKnownHash(''); setHeld(false);
    setAmount(''); setApprovalMode('exact'); setMessage(idleMessage);
    sender.current = undefined; pending.current = undefined;
  }, [scope]);
  const assertCurrent = (captured: SharedWalletSession) => {
    if (currentScope.current !== scope || current.current.walletAddress !== captured.walletAddress || current.current.chainId !== captured.chainId ||
        current.current.browserProvider !== captured.browserProvider || current.current.sessionOnboardInfo !== captured.sessionOnboardInfo)
      throw new Error('Wallet or privacy session changed. Close Token approvals and check again.');
  };
  const run = async (change?: { selection: Selection; target: bigint }) => {
    if (inFlight.current || (change && (held || pending.current))) return;
    inFlight.current = true; setBusy(true); const captured = session;
    try {
      const get = captured.actions?.getCurrentDexSubmissionCapability;
      if (!get || !privacy.ownerAesReady) throw new Error('Connect and unlock your Testnet wallet first.');
      // The durable pending journal survives a changed privacy session or a closed dialog.
      if (pending.current && sender.current?.scope !== scope) pending.current = undefined;
      const cap = sender.current?.scope === scope ? sender.current.cap : await get(BigInt(candidate.chainId), { candidate: 'cheap-history' });
      assertCurrent(captured);
      sender.current = {scope,cap};
      if (change) {
        const { row, action } = change.selection;
        const confirm = async (review: { previousAllowance: bigint; amount: bigint }) => {
          assertCurrent(captured);
          if (review.previousAllowance !== row.allowance || review.amount !== change.target) throw new Error('The allowance changed. Check approvals again.');
          return true;
        };
        const pair = candidate.pairs.find(pair => pair.tokens.some(token => token.toLowerCase() === row.token.toLowerCase()));
        if (!pair) throw new Error('Token is outside the current DEX.');
        const prepared = action === 'revoke'
          ? await cap.prepareSharedPoolAllowanceCleanup({ marketId: pair.marketId,
            canonicalIndex: pair.tokens.findIndex(token => token.toLowerCase() === row.token.toLowerCase()) as 0 | 1, confirm })
          : await cap.prepareSharedWalletAllowance({ token: row.token, amount: change.target, confirm });
        assertCurrent(captured);
        if (prepared) {
          const submitted = await cap.submitSharedPoolApproval(prepared);
          assertCurrent(captured);
          pending.current = { attempt: submitted, action };
        }
        setSelection(undefined);
      }
      if (pending.current) {
        const { attempt, action } = pending.current;
        const result = await attempt.recover(); assertCurrent(captured);
        if (!result.privateAccountingVerified) throw new Error('Approval verification is incomplete. Do not resend.');
        pending.current = undefined;
        setMessage(result.fundingOutcome === 'reverted' ? 'Transaction reverted. The allowance is unchanged.' :
          action === 'revoke' ? 'Revocation verified.' : 'Allowance updated.');
      } else if (!change) {
        const recovered = await cap.reconcilePendingSharedTokenApproval(knownHash || undefined); assertCurrent(captured);
        if (recovered && !recovered.privateAccountingVerified) {
          setHeld(true); throw new Error('The saved approval still needs reconciliation. If the wallet returned no hash, enter its transaction hash. Do not resend.');
        }
        if (recovered) setMessage('Saved approval effect verified against its canonical receipt and private state. The original reviewed amount is unavailable. Current permissions are shown below.');
      }
      const funds = await cap.readSharedTokenFunding(); assertCurrent(captured);
      setHeld(false);
      setRows({ scope, values: funds.tokens.map(token => ({ token: token.address, symbol: token.symbol, allowance: token.allowance })) });
    } catch (error) {
      if (currentScope.current === scope) {
        setHeld(true);
        setSelection(undefined);
        setMessage(error instanceof Error ? error.message : 'Token approvals are unavailable. Do not resend.');
      }
    } finally { inFlight.current = false; setBusy(false); }
  };
  const visible = rows?.scope === scope ? rows.values : [];
  const edit = selected?.action === 'edit' ? selected.row : undefined;
  let target: bigint | undefined = selected?.action === 'revoke' ? 0n : undefined;
  let error = '';
  if (edit) {
    if (approvalMode === 'unlimited') target = MAX_TOKEN_ALLOWANCE;
    else if (amount.trim()) {
      try {
        target = parseDexCandidateTokenAmount(candidate, edit.token, amount, 'Allowance', true);
        if (target === MAX_TOKEN_ALLOWANCE) throw new Error('Use the unlimited option to set an unlimited allowance.');
      } catch (cause) {
        target = undefined;
        error = cause instanceof Error ? cause.message : 'Enter a valid allowance.';
      }
    }
  }
  const canConfirm = !!selected && !held && !pending.current && target !== undefined && target !== selected.row.allowance;
  return <TradeActionConfirmModal confirmation={{
    title: selected ? `${edit ? 'Set' : 'Revoke'} ${selected.row.symbol} allowance` : 'Token approvals',
    primaryLabel: edit ? 'Continue to wallet' : selected ? 'Revoke selected approval' : 'Close',
    ...(selected ? {} : { secondaryLabel: null }),
    message: selected ? edit ? 'Choose how much the DEX can spend. Your wallet will confirm the change.' :
      'Set this token’s DEX allowance to zero. Your wallet will confirm the change.' : message,
    fundingMoves: [], stats: [], summaryRows: selected ? [{ label: 'Current allowance', value: format(selected.row) }] : [] }}
    confirmDisabled={busy || (!!selected && !canConfirm)}
    onCancel={() => { if (!busy) { if (selected) setSelection(undefined); else onClose(); } }}
    onConfirm={() => { if (!busy) { if (canConfirm && selected && target !== undefined) void run({ selection: selected, target }); else if (!selected) onClose(); } }}
    details={<div className="token-approvals-details" aria-busy={busy}>
      {edit ? <div className="token-approval-editor">
        {approvalMode === 'exact' ? <label>Allowance in {edit.symbol}
          <input value={amount} inputMode="decimal" placeholder="0.0" disabled={busy} aria-invalid={!!error}
            aria-describedby={error ? 'token-approval-amount-error' : undefined} onChange={event => setAmount(event.target.value)} />
        </label> : null}
        {error ? <p id="token-approval-amount-error" role="alert">{error}</p> : null}
        <TokenApprovalChoice token={edit.symbol} spender={candidate.core} value={approvalMode} onChange={setApprovalMode} disabled={busy} />
      </div> : null}
      {!selected ? <>
        {held ? <label>Transaction hash (if needed)<input value={knownHash} disabled={busy} onChange={event => setKnownHash(event.target.value.trim())}/></label> : null}
        <button type="button" className="connect-btn" disabled={busy} onClick={() => { void run(); }}>{pending.current ?
          pending.current.action === 'revoke' ? 'Check submitted revocation' : 'Check submitted approval' : 'Check approvals'}</button>
        {visible.map(row => <div key={row.token} className="token-approvals-row">
          <span><strong>{row.symbol}</strong><small>{format(row)}</small></span>
          <button type="button" className="connect-btn" aria-label={`Edit ${row.symbol} allowance`}
            disabled={busy || held || !!pending.current} onClick={() => select(row, 'edit')}>Edit</button>
          <button type="button" className="connect-btn" aria-label={`Revoke ${row.symbol}`}
            disabled={busy || held || !!pending.current || row.allowance === 0n} onClick={() => select(row, 'revoke')}>Revoke</button>
        </div>)}
      </> : null}
      <details className="token-approval-spender" open={selected ? true : undefined}>
        <summary>DEX spender</summary>
        <code>{candidate.core}</code>
      </details>
    </div>}/>;
}
