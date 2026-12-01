import { useEffect, useRef, useState } from 'react';
import { getOnChainFailureMessage } from '../../../lib/appHelpers';
import type { OtcV2ActionRuntime } from '../../../lib/otcV2ActionRuntime';
import { isTradeActionConfirmationCancelledError, type TradeFundingPreflightInput } from '../../../lib/tradeActionConfirm';

export default function DirectTradeRefundControls({ runtime, owner, chainId, escrow, tradeId, locked, disabled, confirmFunding, refresh }: {
  runtime: OtcV2ActionRuntime | null | undefined;
  owner: string;
  chainId: string;
  escrow: string;
  tradeId: string;
  locked: boolean;
  disabled: boolean;
  confirmFunding: (input: TradeFundingPreflightInput) => Promise<void>;
  refresh: () => void;
}) {
  const [selected, setSelected] = useState<{ root: OtcV2ActionRuntime; target: OtcV2ActionRuntime; pending: string | null } | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmedBy, setConfirmedBy] = useState<OtcV2ActionRuntime | null>(null);
  const running = useRef(false);
  const current = selected && selected.root === runtime && selected.target.isCurrent() ? selected : null;

  useEffect(() => {
    let active = true;
    if (!runtime?.isCurrent()) return;
    void (async () => {
      const target = await runtime.forReference?.({ chainId, contractAddress: escrow, orderId: tradeId }) ?? runtime;
      const deployment = target.deployments['direct-v2'];
      if (!target.isCurrent() || (target.directRefund && target.directRefund.ownerAddress.toLowerCase() !== owner) ||
          deployment.chainId !== chainId || deployment.contractAddress !== escrow) {
        throw new Error('The selected Direct escrow is unavailable for this wallet.');
      }
      const pending = await target.directRefund?.pending() ?? null;
      if (active && target.isCurrent()) setSelected({ root: runtime, target, pending });
    })().catch(error => { if (active) setMessage(getOnChainFailureMessage(error, 'Could not check the saved Direct refund.')); });
    return () => { active = false; };
  }, [chainId, escrow, owner, runtime, tradeId]);

  const act = async () => {
    const refund = current?.target.directRefund;
    if (!current || !refund || disabled || running.current) return;
    running.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (current.pending === tradeId) {
        const result = await refund.reconcile(tradeId);
        setMessage(result === 'pending' ? 'The saved refund is still pending.'
          : result === 'failed' ? 'The saved transaction reverted or was replaced.' : 'Refund confirmed.');
        if (result === 'confirmed') setConfirmedBy(current.target);
        if (result !== 'pending') refresh();
      } else if (locked && !current.pending) {
        await confirmFunding({ actionLabel: 'claim refund', confirmationPolicy: 'always', confirmTitle: 'Confirm refund claim',
          confirmButtonLabel: 'Claim refund', requirements: [], tradeSummary: [{ label: 'Offer', value: `#${tradeId}` }] });
        if (!current.target.isCurrent()) throw new Error('The wallet session changed before the refund claim.');
        await refund.claim(tradeId);
        setConfirmedBy(current.target);
        setMessage('Refund confirmed.');
        refresh();
      }
    } catch (error) {
      if (!isTradeActionConfirmationCancelledError(error)) setMessage(getOnChainFailureMessage(error, 'Could not verify the Direct refund.'));
    } finally {
      try {
        if (current.target.isCurrent()) {
          const pending = await refund.pending();
          if (current.target.isCurrent()) setSelected(previous => previous?.target === current.target ? { ...previous, pending } : previous);
        }
      } catch {
        setSelected(previous => previous?.target === current.target ? null : previous);
        setMessage('Could not check the saved refund. Refresh before continuing.');
      } finally {
        running.current = false;
        setBusy(false);
      }
    }
  };

  if (!locked && !current?.pending && !message) return null;
  return <>
    {current?.pending && current.pending !== tradeId ? <p role="status">A refund for offer #{current.pending} needs a status check.</p>
      : current?.target.directRefund && (locked || current.pending) && current.target !== confirmedBy ? <button type="button" className="trade-card-action trade-card-action-accept"
        disabled={disabled || busy} onClick={() => { void act(); }}>
        {busy ? 'Checking…' : current.pending ? 'Check refund' : 'Claim refund'}
      </button> : locked && current && !current.target.directRefund ? <p role="status">Refund claim is unavailable for this deployment.</p>
        : locked && !current && !message ? <p role="status">{runtime?.isCurrent() ? 'Checking refund status…' : 'Refund claim is unavailable.'}</p> : null}
    {message ? <p role="status">{message}</p> : null}
  </>;
}
