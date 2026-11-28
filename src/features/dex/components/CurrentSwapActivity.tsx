import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { STEP_STATE_TEXT, type TransactionStepsModel } from './TransactionSteps';

/**
 * Presentation only (CW-180). The owning workspace keeps every action and safety guard.
 *
 * Swap progress shows inside the swap panel: one thin bar for each step above the main button, the step name in the
 * main button, and one status area below it. Nothing covers the form.
 */

/** Step segments above the main button: the step name over one thin bar for each step. The list adds no control. */
export function CurrentSwapStepBar({ model }: { model: TransactionStepsModel }) {
  return <ol className="dex-v2-swap-steps" aria-label="Swap steps" data-outcome={model.outcome}>
    {model.steps.map(step => <li key={step.label} data-state={step.state}
      aria-current={step.state === 'active' || step.state === 'wallet' ? 'step' : undefined}>
      <span>{step.label}</span><span className="sr-only">: {STEP_STATE_TEXT[step.state]}</span>
    </li>)}
  </ol>;
}

type CurrentSwapStatusProps = {
  /** The cost line shows when no message, result or operation exists. */
  costLine: string;
  status: string | null;
  /** The step position and its short text while a swap runs; the outcome when it ends. */
  meta?: string | null;
  /** The swap ended (complete or stopped). The transaction link then shows next to the outcome. */
  ended?: boolean;
  result?: string | null;
  fundingRecovery?: boolean;
  operation?: { id: string; expiresAt?: string; publicState?: string; privateAccountingUnverified?: boolean } | null;
  /** Block explorer address of the last transaction. */
  transactionUrl?: string | null;
  /** The state-check control at the end of the status row. */
  checkControl?: ReactNode;
  /** Quote facts. They show with the operation facts when the user opens Details. */
  details?: ReactNode;
  /** Recovery controls. They stay in view below the status row. */
  children?: ReactNode;
};

/**
 * The status area below the main button. The message, the result and alerts stay in view. Operation and Quote facts
 * open in place with the Details control; that part has its own scroll, so the panel height stays bounded.
 */
export function CurrentSwapStatus({ costLine, status, meta, ended, result, fundingRecovery, operation, transactionUrl, checkControl, details, children }: CurrentSwapStatusProps) {
  const [open, setOpen] = useState(false);
  const shownResult = result && result !== status ? result : null;
  const idle = !status && !shownResult && !fundingRecovery && !operation;
  const hasDetails = Boolean(operation || details);
  // While the swap runs the link is one of the Details facts. When the swap ends, or no facts exist, it is in the row.
  const linkInRow = Boolean(transactionUrl) && (ended || !hasDetails);
  const transactionLink = transactionUrl ? <a className="dex-v2-progress-transaction" href={transactionUrl} target="_blank" rel="noreferrer">View transaction</a> : null;
  return <section className="dex-v2-swap-status" aria-label="Swap status">
    <div className="dex-v2-swap-status-row">
      <div className="dex-v2-swap-status-text">
        {status ? <p className="dex-v2-current-status" role="status">{status}</p> : null}
        {idle ? <p className="dex-v2-swap-cost">{costLine}</p> : null}
        {meta || linkInRow ? <p className="dex-v2-swap-meta" aria-live="polite">
          {meta ? <span>{meta}</span> : null}
          {linkInRow ? transactionLink : null}
        </p> : null}
      </div>
      <div className="dex-v2-swap-status-tools">
        {hasDetails ? <button type="button" className="dex-v2-swap-details-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          Details{open ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
        </button> : null}
        {checkControl}
      </div>
    </div>
    {shownResult ? <p className="dex-v2-current-result">{shownResult}</p> : null}
    {fundingRecovery ? <p role="alert">Check the pending funding transaction before another request.</p> : null}
    {operation?.privateAccountingUnverified ? <p>Private accounting is not verified.</p> : null}
    {hasDetails ? <div className="dex-v2-swap-details" hidden={!open}>
      {operation ? <dl className="dex-v2-progress-facts">
        <div><dt>Operation</dt><dd>{operation.id}</dd></div>
        {operation.expiresAt ? <div><dt>Expires</dt><dd>{operation.expiresAt}</dd></div> : null}
        {operation.publicState ? <div><dt>Public state</dt><dd>{operation.publicState}</dd></div> : null}
      </dl> : null}
      {details}
      {linkInRow ? null : transactionLink}
    </div> : null}
    {children}
  </section>;
}
