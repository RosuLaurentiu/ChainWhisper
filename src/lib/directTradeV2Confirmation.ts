import type {
  TradeActionConfirmModel,
  TradeActionConfirmSummaryRow
} from './tradeActionConfirm';

export type DirectTradeV2ConfirmationAction =
  | 'create'
  | 'counter'
  | 'replace'
  | 'accept'
  | 'decline'
  | 'cancel';

export type DirectTradeV2ApprovalKind = 'none' | 'erc20' | 'private-erc20';

const actionCopy: Record<DirectTradeV2ConfirmationAction, { title: string; primary: string; verb: string }> = {
  create: { title: 'Review offer', primary: 'Create offer', verb: 'create this offer' },
  counter: { title: 'Review counter-offer', primary: 'Create counter', verb: 'create this counter offer' },
  replace: { title: 'Replace offer', primary: 'Replace offer', verb: 'replace this offer' },
  accept: { title: 'Review purchase', primary: 'Buy', verb: 'accept this offer' },
  decline: { title: 'Refuse offer', primary: 'Refuse offer', verb: 'refuse this offer' },
  cancel: { title: 'Cancel offer', primary: 'Cancel offer', verb: 'cancel this offer' }
};

const privateInputCount = (
  action: DirectTradeV2ConfirmationAction,
  privateTerms: boolean
): number => {
  if (!privateTerms) return 0;
  if (action === 'create' || action === 'counter' || action === 'replace') return 2;
  return action === 'accept' ? 1 : 0;
};

const approvalLabel = (kind: DirectTradeV2ApprovalKind, symbol: string): string => {
  if (kind === 'none') return 'None';
  const token = symbol.trim() || 'Token';
  return kind === 'private-erc20'
    ? `${token}: one-time if needed (1 COTI confirmation + 1 transaction)`
    : `${token}: one-time if needed (1 transaction)`;
};

export const buildDirectTradeV2ActionConfirmation = ({
  action,
  approvalKind,
  approvalSymbol = '',
  privateTerms,
  summaryRows = []
}: {
  action: DirectTradeV2ConfirmationAction;
  approvalKind: DirectTradeV2ApprovalKind;
  approvalSymbol?: string;
  privateTerms: boolean;
  summaryRows?: TradeActionConfirmSummaryRow[];
}): TradeActionConfirmModel => {
  const copy = actionCopy[action];
  const cotiInputs = privateInputCount(action, privateTerms);
  const exit = action === 'decline' || action === 'cancel';
  // CW-219: plain words, no rows the user cannot act on, and the exit tone for refuse and cancel.
  return Object.freeze({
    title: copy.title,
    message: exit ? 'The trade card in the chat updates after the transaction.' : 'Check the terms. The trade card in the chat updates after the transaction.',
    primaryLabel: copy.primary,
    ...(exit ? { tone: 'danger' as const, secondaryLabel: 'Back' } : {}),
    summaryRows: [...summaryRows],
    fundingMoves: [],
    stats: [
      { label: 'Wallet requests', value: `${cotiInputs === 0 ? '' : `${cotiInputs} signature${cotiInputs === 1 ? '' : 's'}, then `}1 transaction to ${copy.verb}` },
      ...(approvalKind === 'none' ? [] : [{ label: 'Token approval', value: approvalLabel(approvalKind, approvalSymbol) }])
    ]
  });
};
