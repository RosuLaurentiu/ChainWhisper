import { useEffect, useRef } from 'react';
import {
  COTI_NETWORK,
  DIRECT_TRADE_ESCROW_CONTRACT_ADDRESS,
  PRIVATE_TRADE_ESCROW_CONTRACT_ADDRESS,
  RECURRING_OTC_CONTRACT_ADDRESS,
  TRADE_ESCROW_CONTRACT_ADDRESS,
  REALTIME_SYNC_BURST_THROTTLE_MS,
  REALTIME_SYNC_DEBOUNCE_MS,
  REALTIME_SYNC_FALLBACK_INTERVAL_MS
} from '../../../lib/appShared';
import { subscribeCotiEventHints, type CotiEventHintStatus } from '../../../lib/appShared/cotiEventHints';
import { CURRENT_P2P_BINDING } from '../../../lib/currentP2PBinding';
import { p2pSyncTradeKey, type P2PSyncAffectedTrade, type P2PSyncReason } from '../../../lib/p2pSyncCoordinator';
import { getTradeHistoryV2EventInterface } from '../../../lib/tradeHistoryV2Events';
import type { ScheduleP2PSyncInput } from './useP2PSyncQueue';
import {
  isWalletTransactionFlowActive,
  recordWalletTransactionFlowStage,
  type WalletTransactionSessionInput
} from '../../../lib/walletTransactionFlow';

const affectedOwnerTrade = (
  log: unknown,
  wallet: string,
  knownOwnerTrades: ReadonlySet<string> | undefined
): P2PSyncAffectedTrade | undefined => {
  if (!log || typeof log !== 'object') return;
  const { address, topics, removed } = log as { address?: unknown; topics?: unknown; removed?: unknown };
  if (removed === true || typeof address !== 'string' || !Array.isArray(topics) || topics.length < 2 ||
      topics.some(topic => typeof topic !== 'string' || !/^0x[0-9a-f]{64}$/i.test(topic))) return;
  const deployment = Object.values(CURRENT_P2P_BINDING.deployments).find(candidate =>
    candidate.contractAddress === address.toLowerCase());
  if (!deployment || (deployment.protocol !== 'standard-v2' && deployment.protocol !== 'private-v2' &&
      deployment.protocol !== 'direct-v2')) return;
  const indexed = getTradeHistoryV2EventInterface(deployment.protocol, deployment.runtimeBytecodeHash)
    .getEvent(topics[0].toLowerCase())?.inputs.filter(input => input.indexed);
  if (!indexed || indexed.length !== topics.length - 1 || indexed[0]?.type !== 'uint256' ||
      !['tradeId', 'orderId', 'originalTradeId', 'originalOrderId'].includes(indexed[0].name)) return;
  const tradeId = Number(BigInt(topics[1]));
  if (!Number.isSafeInteger(tradeId) || tradeId <= 0) return;
  const target = { escrowContract: deployment.contractAddress, tradeId };
  const addressedToWallet = indexed.some((input, index) =>
    input.type === 'address' && ['maker', 'taker', 'filler', 'recipient'].includes(input.name) &&
    topics[index + 1].toLowerCase() === '0x' + wallet.slice(2).padStart(64, '0'));
  // The log schedules a read. The wallet-scoped contract reader still verifies the order.
  if (addressedToWallet || knownOwnerTrades?.has(p2pSyncTradeKey(target))) return target;
};

type UseP2PRealtimeSyncArgs = {
  knownOwnerTrades?: ReadonlySet<string>;
  chainId: number | null;
  getTradeWalletFlowInput: () => WalletTransactionSessionInput;
  routeEscrowContract?: string;
  routeTradeId: number | null;
  routeView: string;
  scheduleP2PSync: (request: ScheduleP2PSyncInput) => void;
  walletAddress: string;
};

export default function useP2PRealtimeSync({
  chainId,
  getTradeWalletFlowInput,
  knownOwnerTrades,
  routeEscrowContract,
  routeTradeId,
  routeView,
  scheduleP2PSync,
  walletAddress
}: UseP2PRealtimeSyncArgs) {
  const wallet = walletAddress.trim().toLowerCase();
  const canRefreshDetail = Boolean(routeTradeId && routeEscrowContract &&
    (routeView === 'trade' || (routeView === 'mine' && wallet)));
  const ownerTradesRef = useRef(knownOwnerTrades);
  ownerTradesRef.current = knownOwnerTrades;
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    let pollIntervalId: number | null = null;
    let hadConnected = false;
    const pendingTrades = new Map<string, P2PSyncAffectedTrade>();
    const currentTestnet = chainId === Number(CURRENT_P2P_BINDING.chainId) && chainId === COTI_NETWORK.chainIdDecimal;

    let realtimeSyncTimerId: number | null = null;
    let lastRealtimeSyncDispatchAt = 0;

    const dispatchRealtimeSync = (reason: P2PSyncReason = 'interval') => {
      if (cancelled || (typeof document !== 'undefined' && document.hidden)) {
        return;
      }
      // The existing sync queue holds and coalesces hints while readers are busy.
      if (isWalletTransactionFlowActive(getTradeWalletFlowInput()) || isWalletTransactionFlowActive()) {
        recordWalletTransactionFlowStage(getTradeWalletFlowInput(), 'trading-realtime-dispatch-held');
        if (reason === 'interval') return;
      }
      lastRealtimeSyncDispatchAt = Date.now();
      const affectedTrades = [...pendingTrades.values()];
      pendingTrades.clear();
      scheduleP2PSync({
        ...(affectedTrades.length ? { affectedTrades } : {}),
        domains: [
          'balances',
          ...(['public', 'swap', 'mine'].includes(routeView) ? (['public-trades'] as const) : []),
          ...(canRefreshDetail ? (['trade-detail'] as const) : [])
        ],
        escrowContract: routeEscrowContract,
        reason: affectedTrades.length ? 'chain-event' : reason,
        tradeId: routeTradeId ?? undefined
      });
    };

    const scheduleRealtimeSync = (reason: P2PSyncReason = 'interval') => {
      if (cancelled) {
        return;
      }
      if (isWalletTransactionFlowActive(getTradeWalletFlowInput()) || isWalletTransactionFlowActive()) {
        recordWalletTransactionFlowStage(getTradeWalletFlowInput(), 'trading-realtime-schedule-held');
        if (reason === 'interval') return;
      }

      const now = Date.now();
      const elapsedSinceLastDispatch = now - lastRealtimeSyncDispatchAt;
      const canDispatchImmediately =
        elapsedSinceLastDispatch >= REALTIME_SYNC_BURST_THROTTLE_MS &&
        realtimeSyncTimerId === null;
      if (canDispatchImmediately) {
        dispatchRealtimeSync(reason);
        return;
      }

      if (realtimeSyncTimerId !== null) {
        return;
      }

      const nextDelay = Math.max(
        REALTIME_SYNC_DEBOUNCE_MS,
        REALTIME_SYNC_BURST_THROTTLE_MS - elapsedSinceLastDispatch
      );
      realtimeSyncTimerId = window.setTimeout(() => {
        realtimeSyncTimerId = null;
        dispatchRealtimeSync(reason);
      }, nextDelay);
    };

    const clearPollFallback = () => {
      if (pollIntervalId !== null) {
        window.clearInterval(pollIntervalId);
        pollIntervalId = null;
      }
    };
    const startPollFallback = () => {
      if (!cancelled && pollIntervalId === null && typeof window !== 'undefined') {
        pollIntervalId = window.setInterval(() => scheduleRealtimeSync('interval'), REALTIME_SYNC_FALLBACK_INTERVAL_MS);
      }
    };
    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      scheduleRealtimeSync('focus');
    };
    const onStatus = (status: CotiEventHintStatus) => {
      if (cancelled) return;
      if (status === 'connected') {
        // A hint can precede its canonical state; keep checking the selected trade.
        if (!canRefreshDetail) clearPollFallback();
        // Reconcile the gap after socket loss through the existing canonical readers.
        if (hadConnected) scheduleRealtimeSync('chain-event');
        hadConnected = true;
      } else startPollFallback();
    };
    startPollFallback();
    if (typeof window !== 'undefined') window.addEventListener('focus', handleVisibilityOrFocus);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    const eventAddresses = currentTestnet
      ? Object.values(CURRENT_P2P_BINDING.deployments).map(deployment => deployment.contractAddress)
      : chainId === 2632500 && COTI_NETWORK.chainIdDecimal === 2632500
        ? [TRADE_ESCROW_CONTRACT_ADDRESS, PRIVATE_TRADE_ESCROW_CONTRACT_ADDRESS,
          DIRECT_TRADE_ESCROW_CONTRACT_ADDRESS, RECURRING_OTC_CONTRACT_ADDRESS]
        : null;
    if (eventAddresses) {
      void subscribeCotiEventHints({
        address: eventAddresses,
        onHint: log => {
          if (currentTestnet && routeView === 'mine' && /^0x[0-9a-f]{40}$/.test(wallet)) {
            const trade = affectedOwnerTrade(log, wallet, ownerTradesRef.current);
            if (trade) pendingTrades.set(p2pSyncTradeKey(trade), trade);
          }
          scheduleRealtimeSync('chain-event');
        },
        onStatus
      }).then(stop => {
        if (cancelled) stop(); else unsubscribe = stop;
      }).catch(() => onStatus('reconnecting'));
    }

    return () => {
      cancelled = true;
      unsubscribe?.();
      clearPollFallback();
      if (typeof window !== 'undefined') window.removeEventListener('focus', handleVisibilityOrFocus);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      if (realtimeSyncTimerId !== null) window.clearTimeout(realtimeSyncTimerId);
    };
  }, [canRefreshDetail, chainId, getTradeWalletFlowInput, routeEscrowContract, routeTradeId,
    routeView, scheduleP2PSync, wallet]);
}
