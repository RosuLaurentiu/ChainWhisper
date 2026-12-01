import type { WalletFundingRequirement } from './walletFunds';

export type TradeActionConfirmationPolicy = 'always' | 'funding-only';

export type TradeActionConfirmSummaryRow = {
  label: string;
  value: string;
};

export type TradeActionConfirmFundingMove = {
  amountLabel: string;
  assetSymbol: string;
  fromLabel?: string;
  reason?: string;
  toLabel?: string;
};

export type TradeActionConfirmStat = {
  label: string;
  value: string;
};

export type TradeActionConfirmModel = {
  fundingMoves: TradeActionConfirmFundingMove[];
  message: string;
  primaryLabel: string;
  secondaryLabel?: string | null;
  stats: TradeActionConfirmStat[];
  summaryRows: TradeActionConfirmSummaryRow[];
  title: string;
  /** CW-219: 'danger' marks an action that ends or removes something. Its main button has the red tint. */
  tone?: 'danger';
};

/** CW-219: a window with a title, one sentence and two buttons, for an action outside a trade (for example in Chat). */
export const buildPlainConfirmModel = (input: { title: string; message: string; primaryLabel: string; tone?: 'danger' }): TradeActionConfirmModel => ({
  ...input, secondaryLabel: 'Back', fundingMoves: [], stats: [], summaryRows: []
});

export type TradeFundingPreflightInput = {
  actionLabel: string;
  confirmButtonLabel?: string;
  confirmMessage?: string;
  confirmationStats?: TradeActionConfirmStat[];
  confirmTitle?: string;
  confirmationPolicy?: TradeActionConfirmationPolicy;
  requirements: WalletFundingRequirement[];
  tradeSummary?: TradeActionConfirmSummaryRow[];
};

export class TradeActionConfirmationCancelledError extends Error {
  constructor(message = 'Action cancelled.') {
    super(message);
    this.name = 'TradeActionConfirmationCancelledError';
  }
}

export const isTradeActionConfirmationCancelledError = (
  error: unknown
): error is TradeActionConfirmationCancelledError =>
  error instanceof TradeActionConfirmationCancelledError ||
  (error instanceof Error && error.name === 'TradeActionConfirmationCancelledError');

const uppercaseFirst = (value: string): string => {
  const trimmed = value.trim();
  return trimmed ? `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}` : 'Trade action';
};

export const shouldRequestTradeActionConfirmation = ({
  confirmationPolicy = 'funding-only',
  fundingMoveCount
}: {
  confirmationPolicy?: TradeActionConfirmationPolicy;
  fundingMoveCount: number;
}): boolean => confirmationPolicy === 'always' || fundingMoveCount > 0;

export const buildTradeActionConfirmModel = ({
  actionLabel,
  confirmationPolicy = 'funding-only',
  confirmButtonLabel,
  confirmMessage,
  confirmationStats,
  confirmTitle,
  fundingMoves,
  tradeSummary = []
}: {
  actionLabel: string;
  confirmationPolicy?: TradeActionConfirmationPolicy;
  confirmButtonLabel?: string;
  confirmMessage?: string;
  confirmationStats?: TradeActionConfirmStat[];
  confirmTitle?: string;
  estimatedFundingPrompts: number;
  fundingMoves: TradeActionConfirmFundingMove[];
  tradeSummary?: TradeActionConfirmSummaryRow[];
  transferTransactionCount: number;
}): TradeActionConfirmModel => {
  const normalizedAction = actionLabel.trim() || 'continue';
  const hasFundingMoves = fundingMoves.length > 0;
  // CW-219: no filler rows. The funding list, the message and the button already name the steps.
  const stats: TradeActionConfirmStat[] = confirmationStats?.length ? [...confirmationStats] : [];
  // An action that ends something has the red button and "Back", so that "Cancel" has one meaning in the window.
  const exit = !hasFundingMoves && /^(cancel|refuse|decline)\b/i.test(confirmButtonLabel?.trim() || normalizedAction);

  return {
    ...(exit ? { tone: 'danger' as const, secondaryLabel: 'Back' } : {}),
    fundingMoves,
    message:
      confirmMessage?.trim() ||
      (hasFundingMoves
        ? 'Move the missing funds into ChainWhisper first, then continue with the trade action.'
        : 'Review this trade action before the wallet approval.'),
    primaryLabel:
      hasFundingMoves
        ? `Move funds and ${normalizedAction}`
        : confirmButtonLabel?.trim() || uppercaseFirst(normalizedAction),
    stats,
    summaryRows: tradeSummary,
    title:
      confirmTitle?.trim() ||
      (hasFundingMoves
        ? `Move funds and ${normalizedAction}`
        : confirmationPolicy === 'always'
          ? `Confirm ${normalizedAction}`
          : uppercaseFirst(normalizedAction))
  };
};
