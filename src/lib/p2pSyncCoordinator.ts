export type P2PSyncReason = 'initial' | 'manual' | 'focus' | 'interval' | 'chain-event' | 'wallet-action';

export type P2PSyncDomain = 'public-trades' | 'wallet-trades' | 'trade-detail' | 'balances';

export const mergeP2PSyncReasons = <T extends string>(previous: T | undefined, next: T): T =>
  previous === 'manual' || ((previous === 'wallet-action' || previous === 'trade-action') && next !== 'manual')
    ? previous : next;

export type P2PSyncAffectedTrade = Readonly<{ escrowContract: string; tradeId: number }>;

export const p2pSyncTradeKey = ({ escrowContract, tradeId }: P2PSyncAffectedTrade): string =>
  escrowContract.toLowerCase() + ':' + tradeId;

export type P2PSyncRequest<TSigner = unknown> = {
  affectedTrades?: readonly P2PSyncAffectedTrade[];
  domains: Set<P2PSyncDomain>;
  escrowContract?: string;
  reason: P2PSyncReason;
  signer?: TSigner;
  tradeId?: number;
};

export const mergeP2PSyncRequests = <TSigner>(
  previous: P2PSyncRequest<TSigner> | null | undefined,
  next: P2PSyncRequest<TSigner>
): P2PSyncRequest<TSigner> => {
  const affected = [...(previous?.affectedTrades ?? []), ...(next.affectedTrades ?? [])];
  const affectedTrades = [...new Map(affected.map(trade => [p2pSyncTradeKey(trade), trade])).values()];
  return {
    ...(affectedTrades.length ? { affectedTrades } : {}),
    domains: new Set([...(previous?.domains ?? []), ...next.domains]),
    escrowContract: next.escrowContract ?? previous?.escrowContract,
    reason: mergeP2PSyncReasons(previous?.reason, next.reason),
    signer: next.signer ?? previous?.signer,
    tradeId: next.tradeId ?? previous?.tradeId
  };
};

export const shouldUseSilentP2PSync = (reason: P2PSyncReason): boolean => reason !== 'manual';
