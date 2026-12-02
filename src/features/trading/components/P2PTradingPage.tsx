import type { OtcV2ActionRuntime } from '../../../lib/otcV2ActionRuntime';
import type { OnboardInfo } from '@coti-io/coti-ethers';
import { ArrowLeft, WalletCards } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type SetStateAction } from 'react';
import { isP2PBookHoldMessage } from '../../../lib/privateBookV2Actions';
import { AppTab, AppTabList } from '../../../shared/ui/AppTabs';
import {
  COTI_NETWORK,
  PRIVATE_TRADE_ESCROW_CONTRACT_ADDRESS,
  TRADE_ESCROW_CONTRACT_ADDRESS,
  buildTradeSnapshotKey,
  formatTokenAmount,
  getProviderErrorMessage,
  isWalletAddress,
  mergeOnboardInfo,
  shortenAddress,
  type Eip1193Provider,
  type TradeFeeModeSelection,
  type TradeSnapshot
} from '../../../lib/appShared';
import { getPreferredBrowserWalletId, saveWalletPreference } from '../../../lib/appStorage';
import {
  buildWalletAesHealthState,
  clearCotiAesUnlockRequest,
  clearFallbackAesSessionOnboardInfo,
  createWalletScopedSnapAesState,
  readFallbackAesSessionOnboardInfo,
  resetOnboardInfoForFreshAes,
  resetSignerOnboardInfoForFreshAes,
  resolveWalletScopedSnapAesState,
  type WalletScopedSnapAesState
} from '../../../lib/cotiAesUnlock';
import { getCotiSnapAesStatus, type CotiSnapAesStatus } from '../../../lib/cotiSnap';
import {
  DEFAULT_TRADE_EXPIRY_HOURS,
  PRIVATE_COTI_TOKEN_ADDRESS,
  PRIVATE_GCOTI_TOKEN_ADDRESS,
  TESTNET_CANDIDATE_TRADE_TOKEN_SELECTIONS,
  USING_CHAINWHISPER_TESTNET_CANDIDATE_TOKENS,
  resolveTradePresetKind,
  type TradeTokenPresetKey
} from '../../../lib/appHelpers';
import { resolveTradeBudgetPrivacyForPairChange } from '../../../lib/tradeComposer';
import {
  type TradePricingField
} from '../../../lib/tradePricing';
import { resolveCanonicalTradeActionSide, resolveDisplayedTradeActionSide } from '../../../lib/tradePerspective';
import {
  hasSessionAesKey,
  resolveTradingBrowserWalletState
} from '../../../lib/walletSession';
import {
  buildBrowserWalletRuntimeScopeKey,
  resolveBrowserWalletPrivacyReadScope,
  type BrowserWalletPrivacyReadScope
} from '../../../lib/browserWalletRuntimeScope';
import useP2PTradeRoute, {
  buildPrivateLiquidityPositionPath,
  buildPrivateLiquidityWorkspacePath,
  buildTradeSurfacePath,
  buildTradeTerminalPath,
  type TradeEntryMode
} from '../hooks/useP2PTradeRoute';
import useCarbonPairReferences from '../hooks/useCarbonPairReferences';
import type { CarbonPairReferenceDisplay, CarbonPriceAsset } from '../../../lib/carbonMarketPrice';
import { readCurrentDexDisplay } from '../../../lib/currentDexDisplay';
import { formatP2PDexPoolReferenceDisplay, resolveP2PDexMarket, type P2PDexMarketSource } from '../../../lib/p2pDexMarketReference';
import P2PDexPoolReferenceProbe from './P2PDexPoolReferenceProbe';
import { mergeTradeSnapshotEnrichment } from '../hooks/useP2PTradeData';
import useP2PTradeActions from '../hooks/useP2PTradeActions';
import DirectTradeRefundControls from './DirectTradeRefundControls';
import useP2PTradeComposerActions from '../hooks/useP2PTradeComposerActions';
import useP2PRealtimeSync from '../hooks/useP2PRealtimeSync';
import { p2pSyncTradeKey } from '../../../lib/p2pSyncCoordinator';
import useP2PTradeSigner from '../hooks/useP2PTradeSigner';
import useP2PTradeTokenData, {
  OTC_V2_BACKGROUND_TOKEN_INFO_LOAD_OPTIONS
} from '../hooks/useP2PTradeTokenData';
import useTradeTerminalHistoryHydration from '../hooks/useTradeTerminalHistoryHydration';
import useTradeDeskLists from '../hooks/useTradeDeskLists';
import useP2PTradeAgentSession from '../hooks/useP2PTradeAgentSession';
import useP2PTradeAgentActions from '../hooks/useP2PTradeAgentActions';
import useP2PAppHelp from '../hooks/useP2PAppHelp';
import useP2PActionFeedback from '../hooks/useP2PActionFeedback';
import useP2PTradeAccessMemory from '../hooks/useP2PTradeAccessMemory';
import useP2PTradeDeskNavigation from '../hooks/useP2PTradeDeskNavigation';
import useP2PTradeWalletPromptFlow from '../hooks/useP2PTradeWalletPromptFlow';
import useTradeDeskViewModel from '../hooks/useTradeDeskViewModel';
import useOtcSwapQuoteState from '../hooks/useOtcSwapQuoteState';
import useOtcSwapPairSelections from '../hooks/useOtcSwapPairSelections';
import useOtcSwapReviewState from '../hooks/useOtcSwapReviewState';
import useOtcSwapRouteActions from '../hooks/useOtcSwapRouteActions';
import useP2PTradeTerminalRouteEffects from '../hooks/useP2PTradeTerminalRouteEffects';
import useP2PTradingBalances from '../hooks/useP2PTradingBalances';
import useP2PTradeComposerModel from '../hooks/useP2PTradeComposerModel';
import useOneOffTradeV2Data from '../hooks/useOneOffTradeV2Data';
import useOtcTradeHistoryV2Data from '../hooks/useOtcTradeHistoryV2Data';
import useP2PSyncQueue from '../hooks/useP2PSyncQueue';
import useP2PTradeFundingPreflight from '../hooks/useP2PTradeFundingPreflight';
import useP2PTradeEntryNavigation from '../hooks/useP2PTradeEntryNavigation';
import useTerminalAssetBalanceLabel from '../hooks/useTerminalAssetBalanceLabel';
import usePrivateLiquidityWorkspaceData from '../hooks/usePrivateLiquidityWorkspaceData';
import usePrivateLiquidityPositionAction from '../hooks/usePrivateLiquidityPositionAction';
import usePrivateLiquidityHiddenIntentAction from '../hooks/usePrivateLiquidityHiddenIntentAction';
import usePrivateLiquidityHiddenIntentOwnerData from '../hooks/usePrivateLiquidityHiddenIntentOwnerData';
import usePrivateLiquidityOwnerData from '../hooks/usePrivateLiquidityOwnerData';
import useTradePricingSync from '../hooks/useTradePricingSync';
import useTradeTerminalLinkActions from '../hooks/useTradeTerminalLinkActions';
import LinkTradeV2Terminal from './LinkTradeV2Terminal';
import LinkTradeV2FillControls from './LinkTradeV2FillControls';
import CounterTradeV2Controls, { CounterTradeV2ParticipantControls } from './CounterTradeV2Controls';
import TradeBalanceDisclosureV2 from './TradeBalanceDisclosureV2';
import type { TradeBalanceDisclosureProtocol } from '../../../lib/currentP2PBinding';
import CounterTradeV2Activity, { useCounterTradeV2Activity, resolveCounterActivityRuntime, isCounterActivitySelectionCurrent, type CounterActivitySelection } from './CounterTradeV2Activity';
import LinkTradeV2Activity, { useLinkTradeV2Activity } from './LinkTradeV2Activity';
import LinkTradeV2CreationRecoveryPanel from './LinkTradeV2CreationRecoveryPanel';
import PrivateBookV2RecoveryPanel from './PrivateBookV2RecoveryPanel';
import LinkTradeV2OwnerControls from './LinkTradeV2OwnerControls';
import useTradeDeskSelectionActions from '../hooks/useTradeDeskSelectionActions';
import useCloseTradeTerminalPanel from '../hooks/useCloseTradeTerminalPanel';
import useBlockTimestampCache from '../../../shared/hooks/useBlockTimestampCache';
import useVisualViewportKeyboardOpen from '../../../shared/hooks/useVisualViewportKeyboardOpen';
import { useStoredWalletPreference } from '../../wallet/hooks/useStoredWalletPreference';
import {
  buildWalletReadAccountsKey,
  resolveTradeActionWalletAddress as resolveTradeActionWalletAddressForScope,
} from '../../../lib/walletAccountScope';
import { type OtcSwapInputMode, type OtcSwapQuoteCandidate } from '../../../lib/otcSwapQuote';
import {
  loadOtcSwapFillNotes,
  selectOtcSwapFillNotesForOwner,
  type OtcSwapFillNote,
  type OtcSwapIntent
} from '../../../lib/otcSwapIntent';
import {
  canUseTradeAgentAction,
  getTradeAgentActionButtonLabel,
  getTradeAgentActionCta,
  getTradeAgentActionDescription
} from '../../../lib/tradeAgent';
import { resolveTradeAgentReadiness } from '../../../lib/tradeAgentReadiness';
import { PRIVATE_LIQUIDITY_V2_DEPLOYMENT_CONFIG } from '../../../lib/privateLiquidityV2Deployment';
import { findOtcV2Deployment, OTC_V2_DEPLOYMENT_CATALOG } from '../../../lib/otcV2DeploymentCatalog';
import { buildPrivateLiquidityPositionToken } from '../../../lib/privateLiquidityPositionFlow';
import { getAppHelpReadinessTopicId, type AppHelpReason } from '../../../lib/appHelpLaunch';
import {
  isWalletTransactionFlowActive,
  recordWalletTransactionFlowStage
} from '../../../lib/walletTransactionFlow';
import OtcOffersPanel from './OtcOffersPanel';
import PrivateLiquidityWorkspace from './PrivateLiquidityWorkspace';
import {
  canEditPublicTrade,
  filterAndSortTradeDesk,
  getSnapshotKey,
  readInitialTradeBrowserWalletId,
  type TradeDeskSortMode,
  type TradeDeskTypeFilter
} from '../../../lib/p2pTradeView';
import {
  buildLinkedTradeContext,
  resolveTradeChatTarget
} from '../../../lib/linkedTradeContext';
import TradeAccessSettings from './TradeAccessSettings';
import TradeActionConfirmModal from './TradeActionConfirmModal';
import TradeAgentPanel from './TradeAgentPanel';
import TradeCounterParentSummary from './TradeCounterParentSummary';
import { DexViewTabs, TradeViewTabs } from './TradeDeskTabs';
import TradeMarketOverviewPanel from './TradeMarketOverviewPanel';
import { isP2PWalletRequiredMessage, P2P_WALLET_REQUIRED_MESSAGE } from '../p2pWalletNotice';
import TradeMyTradesSection from './TradeMyTradesSection';
import {
  type TradeOrderCardProps
} from './TradeOrderLists';
import {
  TradeTerminalHistoryRenderer,
  TradeTerminalRenderer,
  type TradeTerminalRendererProps
} from './TradeTerminalRenderer';
import {
  TradeCreatedLinkPanel,
  TradeTerminalCreatedNotice,
  TradeTerminalOpenPanel,
  TradeTerminalRouteStatus
} from './TradeTerminalDrawerPanels';
import TradeComposerPanel from './TradeComposerPanel';
import {
  resolveTerminalHistoryMergeWalletKey,
  resolveTerminalHistoryWallet,
  type TerminalHistoryConfigParams
} from './tradeTerminalHistoryConfig';

import {
  EMPTY_STALE_TOKEN_ADDRESSES,
  OPEN_TERMINAL_LABEL,
  resolveTradeComposerEscrowContract,
  resolveTradeComposerSendContract,
  PendingTradeRecoveryDisclosure,
  buildOtcV2DataScopeKey,
  buildMakerControlsKey,
  mergeOnboardInfoByAddress,
  onboardInfoEqual,
  renderP2PEmptyState,
  isP2PParticipantReadPassPending,
  selectTerminalBalance,
  shouldLoadP2PTradeHistory,
  type MakerControlsSurface,
  type MyTradeGroupView,
  type P2PTradingPageProps,
  type TerminalFillInputSide,
  type TerminalBalanceSelection,
  type TerminalReturnSurface,
  type TradeCreateMode,
  type TradeFilterRouteScope,
  type TradeSigner,
  type TradeVisibility
} from './P2PTradingPage.helpers';
import { AppTooltip } from '../../../shared/ui/AppTooltip';
import { buildApprovedOffersQaCandidates, buildApprovedManagementQaTrades } from './P2PTradingPage.designQa';

export default function P2PTradingPage({
  renderTradingHeader,
  dexMarketCandidate,
  isMobileNav = false,
  priceDisplayInverted,
  onPriceDisplayInvertedChange,
  sharedWalletSession,
  onInitialOwnerDiscoverySettled,
  onParticipantReadPassChange,
  linkTradeV2ReadContext,
  appHelpLaunchContext,
  onAppHelpLaunchConsumed,
  onOpenAppHelp,
  onOpenInternalAppLink,
  onOpenTradeConversation
}: P2PTradingPageProps) {
  const designQaParams = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search)
    : null;
  const approvedOffersDesignQa = import.meta.env.DEV && designQaParams?.get('designQa') === 'approved-offers';
  const approvedOffersQaState = approvedOffersDesignQa
    ? designQaParams?.get('offersState') ?? 'ready'
    : 'ready';
  const approvedOffersQaActionState = approvedOffersDesignQa && [
    'wallet',
    'pending',
    'success',
    'error',
    'uncertain'
  ].includes(designQaParams?.get('actionState') ?? '')
    ? designQaParams?.get('actionState') as 'wallet' | 'pending' | 'success' | 'error' | 'uncertain'
    : null;
  const offersQaHidesCandidates = approvedOffersDesignQa && [
    'loading',
    'error',
    'empty',
    'stale'
  ].includes(approvedOffersQaState);
  const approvedOffersQaCandidates = useMemo<OtcSwapQuoteCandidate[]>(
    () => approvedOffersDesignQa ? buildApprovedOffersQaCandidates() : [],
    [approvedOffersDesignQa]
  );
  const mobileKeyboardOpen = useVisualViewportKeyboardOpen(isMobileNav);
  const {
    buildTradeShareUrl,
    navigateToTradePath,
    openTrade,
    rememberTradeTerminalReturn,
    route,
    showEmptyTradeRoute
  } = useP2PTradeRoute();
  const { resolveBlockTimestampMap } = useBlockTimestampCache();
  const walletPreference = useStoredWalletPreference();
  const preferredBrowserWalletId = getPreferredBrowserWalletId(walletPreference);
  const initialSharedWalletAddress = sharedWalletSession?.walletAddress.trim() ?? '';
  const initialSharedBrowserWallet =
    sharedWalletSession?.activeSignerSource === 'metamask' ? sharedWalletSession : null;
  const sharedWalletActions = sharedWalletSession?.actions;
  const sharedWalletActionsAvailable = Boolean(sharedWalletActions);
  const [localWalletAddress, setWalletAddress] = useState(() => initialSharedWalletAddress);
  const [localChainId, setChainId] = useState<number | null>(() =>
    initialSharedWalletAddress ? sharedWalletSession?.chainId ?? null : null
  );
  const [walletError, setWalletError] = useState('');
  const [localSelectedWalletId, setSelectedWalletId] = useState(() =>
    initialSharedBrowserWallet?.browserWalletId || readInitialTradeBrowserWalletId()
  );
  const [connectingWalletId] = useState('');
  const [localConnectedWalletLabel, setConnectedWalletLabel] = useState(
    () => initialSharedBrowserWallet?.browserWalletLabel || 'Wallet'
  );
  const [onboardInfoByAddress, setOnboardInfoByAddress] = useState<Record<string, OnboardInfo>>(
    () => sharedWalletSession?.sessionOnboardInfo ?? {}
  );
  const [tradeFeeModeSelection, setTradeFeeModeSelection] = useState<TradeFeeModeSelection>('coti');
  const [, setTradeCreateMode] = useState<TradeCreateMode>('one-off');
  const [tradeVisibility, setTradeVisibility] = useState<TradeVisibility>('public');
  const [directTradeRecipient, setDirectTradeRecipient] = useState('');
  const [tradeOfferTokenSelection, setTradeOfferTokenSelection] = useState<TradeTokenPresetKey>(
    USING_CHAINWHISPER_TESTNET_CANDIDATE_TOKENS
      ? TESTNET_CANDIDATE_TRADE_TOKEN_SELECTIONS.privateBase
      : PRIVATE_GCOTI_TOKEN_ADDRESS.toLowerCase()
  );
  const [tradeRequestTokenSelection, setTradeRequestTokenSelection] = useState<TradeTokenPresetKey>(
    USING_CHAINWHISPER_TESTNET_CANDIDATE_TOKENS
      ? TESTNET_CANDIDATE_TRADE_TOKEN_SELECTIONS.privateQuote
      : PRIVATE_COTI_TOKEN_ADDRESS.toLowerCase()
  );
  const [createBaseIsOffer, setCreateBaseIsOffer] = useState(true);
  const [createPairEdited, setCreatePairEdited] = useState(false);
  const [swapSellTokenSelection, setSwapSellTokenSelection] = useState<TradeTokenPresetKey>(
    USING_CHAINWHISPER_TESTNET_CANDIDATE_TOKENS
      ? TESTNET_CANDIDATE_TRADE_TOKEN_SELECTIONS.privateQuote
      : PRIVATE_COTI_TOKEN_ADDRESS.toLowerCase()
  );
  const [swapBuyTokenSelection, setSwapBuyTokenSelection] = useState<TradeTokenPresetKey>(
    USING_CHAINWHISPER_TESTNET_CANDIDATE_TOKENS
      ? TESTNET_CANDIDATE_TRADE_TOKEN_SELECTIONS.privateBase
      : PRIVATE_GCOTI_TOKEN_ADDRESS.toLowerCase()
  );
  const [swapSellAmountInput, setSwapSellAmountInput] = useState('');
  const [swapBuyAmountInput, setSwapBuyAmountInput] = useState(() => approvedOffersDesignQa ? '500' : '');
  const [swapInputMode, setSwapInputMode] = useState<OtcSwapInputMode>('buy');
  const [swapActionMode, setSwapActionMode] = useState<OtcSwapInputMode>('buy');
  const [localSwapPriceDisplayInverted, setLocalSwapPriceDisplayInverted] = useState(false);
  const swapPriceDisplayInverted = priceDisplayInverted ?? localSwapPriceDisplayInverted;
  const setSwapPriceDisplayInverted = useCallback((update: SetStateAction<boolean>) => {
    const next = typeof update === 'function' ? update(swapPriceDisplayInverted) : update;
    if (onPriceDisplayInvertedChange) {
      onPriceDisplayInvertedChange(next);
      return;
    }
    setLocalSwapPriceDisplayInverted(next);
  }, [onPriceDisplayInvertedChange, swapPriceDisplayInverted]);
  const [tradeOfferCustomTokenAddress, setTradeOfferCustomTokenAddress] = useState('');
  const [tradeRequestCustomTokenAddress, setTradeRequestCustomTokenAddress] = useState('');
  const [tradeOfferAmountInput, setTradeOfferAmountInput] = useState('');
  const [tradeRequestAmountInput, setTradeRequestAmountInput] = useState('');
  const [tradePriceInput, setTradePriceInput] = useState('');
  const [tradePricingEditedFields, setTradePricingEditedFields] = useState<TradePricingField[]>([]);
  const [tradeHasNoExpiry, setTradeHasNoExpiry] = useState(false);
  const [tradeExpiryHoursInput, setTradeExpiryHoursInput] = useState(DEFAULT_TRADE_EXPIRY_HOURS);
  const [tradeHidePrivateLiquidity, setTradeHidePrivateLiquidity] = useState(true);
  const [tradeActionError, setTradeActionError] = useState('');
  const [creatingTrade, setCreatingTrade] = useState(false);
  const [createdTradeId, setCreatedTradeId] = useState<number | null>(null);
  const [createdTradeLink, setCreatedTradeLink] = useState('');
  // CW-188: the link of a created trade belongs to the terms that made it. It goes when the user changes the form.
  const clearCreatedTrade = () => { setCreatedTradeLink(''); setCreatedTradeId(null); };
  const [linkOwnerActionState, setLinkOwnerActionState] = useState<{ wallet: string; busy: boolean } | null>(null);
  const [tradeLinkInput, setTradeLinkInput] = useState('');
  const [swapOrderLinkInput, setSwapOrderLinkInput] = useState('');
  const [swapPinnedTradeKey, setSwapPinnedTradeKey] = useState('');
  const [swapOrderLinkError, setSwapOrderLinkError] = useState('');
  const [terminalFillInputSide, setTerminalFillInputSide] = useState<TerminalFillInputSide>('pay');
  const [terminalPayInput, setTerminalPayInput] = useState('');
  const [terminalBuyInput, setTerminalBuyInput] = useState('');
  const [terminalHistorySheetKey, setTerminalHistorySheetKey] = useState('');
  const [terminalPanelTab, setTerminalPanelTab] = useState<'overview' | 'activity'>('overview');
  const [emptyTerminalDrawerOpen, setEmptyTerminalDrawerOpen] = useState(
    () => route.view === 'trade' && route.tradeId === null
  );
  const [expandedMakerControls, setExpandedMakerControls] = useState<Record<string, boolean>>({});
  const [myTradeGroupView, setMyTradeGroupView] = useState<MyTradeGroupView>('received');
  const [selectedMyTradeDetailKey, setSelectedMyTradeDetailKey] = useState('');
  const [counterSelection, setCounterSelection] = useState<CounterActivitySelection | null>(null);
  const [counterResolved, setCounterResolved] = useState<{ selection: NonNullable<typeof counterSelection>; target?: NonNullable<OtcV2ActionRuntime['counter']>; error?: string } | null>(null);
  const [linkSelectionVersion, setLinkSelectionVersion] = useState(0);
  const counterHeadingRef = useRef<HTMLHeadingElement>(null);
  const [historyTransactionTimestamps, setHistoryTransactionTimestamps] = useState<Record<string, number>>({});
  const [historyLifecycleTxHashes, setHistoryLifecycleTxHashes] = useState<Record<string, string>>({});
  const [historyTransactionTxHashes, setHistoryTransactionTxHashes] = useState<Record<string, string>>({});
  const [swapFillNotes, setSwapFillNotes] = useState<OtcSwapFillNote[]>(() => loadOtcSwapFillNotes());
  // CW-204: a fill note belongs to the wallet that made the fill; another wallet in this browser does not see it.
  const fillNoteOwnerRef = useRef('');
  const activeTerminalSwapIntentRef = useRef<OtcSwapIntent | null>(null);
  const {
    clearActionNotice,
    copyWithFeedback,
    getTransactionLinkFeedbackProps,
    lastCopiedKey,
    pushActionNotice,
    renderP2PActionNotice,
    requestTradeActionConfirmation,
    resolveTradeActionConfirmation,
    tradeActionConfirmation
  } = useP2PActionFeedback({
    activeTerminalSwapIntentRef,
    fillNoteOwnerRef,
    setSwapFillNotes,
    swapFillNotes
  });
  const appliedDesignQaActionStateRef = useRef('');
  useEffect(() => {
    if (!approvedOffersQaActionState || appliedDesignQaActionStateRef.current === approvedOffersQaActionState) {
      return;
    }
    appliedDesignQaActionStateRef.current = approvedOffersQaActionState;
    pushActionNotice({
      action: 'fill',
      status: approvedOffersQaActionState,
      surface: 'terminal',
      message: approvedOffersQaActionState === 'error'
        ? 'Wallet rejected the request. No transaction was submitted.'
        : approvedOffersQaActionState === 'uncertain'
          ? 'Transaction submitted, but COTI confirmation timed out. Check wallet activity before retrying.'
          : undefined
    });
  }, [approvedOffersQaActionState, pushActionNotice]);
  const lastAppliedSwapPinnedTradeKeyRef = useRef('');
  const lastSyncedRouteSwapTradeKeyRef = useRef('');
  const [reversedRateTradeIds, setReversedRateTradeIds] = useState<Record<string, boolean>>({});
  const initialTerminalReturnSurface: TerminalReturnSurface = route.routeFamily === 'trades' ? 'public' : 'swap';
  const terminalReturnSurfaceRef = useRef<TerminalReturnSurface>(initialTerminalReturnSurface);
  const mobileDeskScrollRef = useRef<Record<TerminalReturnSurface, number>>({ swap: 0, agent: 0, public: 0, mine: 0 });
  const mobileTerminalReturnSurfaceRef = useRef<TerminalReturnSurface>(initialTerminalReturnSurface);
  const [walletScopedSnapAesState, setWalletScopedSnapAesState] = useState<WalletScopedSnapAesState | null>(null);
  const [counterParentTrade, setCounterParentTrade] = useState<TradeSnapshot | null>(null);
  const [editingTrade, setEditingTrade] = useState<TradeSnapshot | null>(null);

  const providerRef = useRef<Eip1193Provider | null>(initialSharedBrowserWallet?.browserProvider ?? null);
  const signerCacheRef = useRef<Record<string, TradeSigner>>({});
  const tradeLinkInputRef = useRef<HTMLInputElement | null>(null);

  const tradingBrowserWalletState = resolveTradingBrowserWalletState({
    localBrowserProvider: providerRef.current,
    localChainId,
    localConnectedWalletLabel,
    localSelectedWalletId,
    localWalletAddress,
    sharedWalletSession
  });
  const walletAddress = tradingBrowserWalletState.walletAddress;
  const chainId = tradingBrowserWalletState.chainId;
  const selectedWalletId = tradingBrowserWalletState.selectedWalletId;
  const effectiveBrowserProvider = tradingBrowserWalletState.browserProvider;
  useEffect(() => {
    if (!tradingBrowserWalletState.usesSharedBrowserWallet) {
      return;
    }
    providerRef.current = effectiveBrowserProvider;
  }, [effectiveBrowserProvider, tradingBrowserWalletState.usesSharedBrowserWallet]);
  const onCotiNetwork = chainId === COTI_NETWORK.chainIdDecimal;
  const walletKey = walletAddress.trim().toLowerCase();
  useEffect(() => {
    fillNoteOwnerRef.current = walletKey;
  }, [walletKey]);
  const ownSwapFillNotes = useMemo(
    () => selectOtcSwapFillNotesForOwner(swapFillNotes, walletKey),
    [swapFillNotes, walletKey]
  );
  const privateLiquidityWalletAddress =
    sharedWalletSession?.activeSignerSource === 'metamask'
      ? sharedWalletSession.walletAddress
      : null;
  const privateLiquidityData = usePrivateLiquidityWorkspaceData({
    enabled: route.view === 'mine' && (route.privateLiquidityView === 'mine' || route.privateLiquidityView === 'intents'),
    config: PRIVATE_LIQUIDITY_V2_DEPLOYMENT_CONFIG,
    walletAddress: privateLiquidityWalletAddress,
    selectedPositionId: route.privateLiquidityPositionId
  });
  const privateLiquidityWalletReady = Boolean(
    PRIVATE_LIQUIDITY_V2_DEPLOYMENT_CONFIG.status === 'active' &&
    privateLiquidityWalletAddress &&
    sharedWalletSession?.chainId?.toString() === PRIVATE_LIQUIDITY_V2_DEPLOYMENT_CONFIG.manifest.chainId &&
    sharedWalletSession?.activeSignerSource === 'metamask' &&
    sharedWalletActions?.getPrivateLiquidityCapability
  );
  const previousWalletKeyRef = useRef(walletKey);
  const activeWalletKeyRef = useRef(walletKey);
  activeWalletKeyRef.current = walletKey;
  const {
    forgetTradeAccessSecret,
    rememberTradeAccessSecret,
    resolveKnownTradeAccessSecret
  } = useP2PTradeAccessMemory({ walletKey });
  const sharedWalletKey = sharedWalletSession?.walletAddress.trim().toLowerCase() ?? '';
  const sharedWalletAesHealth = walletKey
    ? sharedWalletSession?.walletAesHealthByAddress?.[walletKey] ?? null
    : null;
  const sharedWalletHasAes = Boolean(
    walletKey &&
    sharedWalletKey === walletKey &&
    sharedWalletSession?.sessionOnboardInfo?.[walletKey]?.aesKey &&
    sharedWalletAesHealth?.status !== 'key-mismatch'
  );
  const effectiveOnboardInfoByAddress = useMemo(() => {
    if (!walletKey || sharedWalletKey !== walletKey) {
      return onboardInfoByAddress;
    }
    return mergeOnboardInfoByAddress(
      onboardInfoByAddress,
      walletKey,
      sharedWalletSession?.sessionOnboardInfo?.[walletKey]
    );
  }, [onboardInfoByAddress, sharedWalletKey, sharedWalletSession?.sessionOnboardInfo, walletKey]);
  const walletHasAes = hasSessionAesKey(walletKey, effectiveOnboardInfoByAddress) || sharedWalletHasAes;
  const privateLiquidityRuntimeScopeKey = PRIVATE_LIQUIDITY_V2_DEPLOYMENT_CONFIG.status === 'active'
    ? buildBrowserWalletRuntimeScopeKey({
        activeSignerSource: sharedWalletSession?.activeSignerSource,
        deploymentFingerprint: PRIVATE_LIQUIDITY_V2_DEPLOYMENT_CONFIG.fingerprint,
        expectedChainId: BigInt(PRIVATE_LIQUIDITY_V2_DEPLOYMENT_CONFIG.manifest.chainId),
        session: sharedWalletSession ? {
          address: sharedWalletSession.walletAddress,
          chainId: sharedWalletSession.chainId,
          walletId: sharedWalletSession.browserWalletId,
          provider: sharedWalletSession.browserProvider ?? undefined
        } : null,
        walletAddress: privateLiquidityWalletAddress ?? ''
      })
    : null;
  const privateLiquidityPrivacyReadScopeRef = useRef<BrowserWalletPrivacyReadScope | null>(null);
  privateLiquidityPrivacyReadScopeRef.current = resolveBrowserWalletPrivacyReadScope(
    privateLiquidityRuntimeScopeKey, sharedWalletHasAes, privateLiquidityPrivacyReadScopeRef.current);
  const privateLiquidityOwnerData = usePrivateLiquidityOwnerData({
    deployment: privateLiquidityData.deployment,
    model: privateLiquidityData.model,
    historyPages: privateLiquidityData.historyPages,
    walletAddress: privateLiquidityWalletAddress,
    walletReady: privateLiquidityWalletReady,
    walletActions: sharedWalletActions,
    privacyReadScope: privateLiquidityPrivacyReadScopeRef.current
  });
  const walletReadAccounts = useMemo(
    () =>
      sharedWalletSession?.walletReadAccounts?.length
        ? sharedWalletSession.walletReadAccounts
        : walletKey
          ? [
              {
                address: walletKey,
                canReadPrivate: walletHasAes,
                isActionAccount: true,
                key: walletKey,
                label: 'Connected wallet',
                role: 'owner' as const
              }
            ]
          : [],
    [sharedWalletSession?.walletReadAccounts, walletHasAes, walletKey]
  );
  const walletReadAccountsKey = useMemo(
    () => buildWalletReadAccountsKey(walletReadAccounts),
    [walletReadAccounts]
  );
  const activeWalletScopedSnapAesState = resolveWalletScopedSnapAesState(
    walletScopedSnapAesState,
    walletKey,
    effectiveBrowserProvider
  );
  const cotiSnapAesStatus = activeWalletScopedSnapAesState?.status ?? 'unknown';
  const activeStaleTokenAddresses =
    activeWalletScopedSnapAesState?.staleTokenAddresses ?? EMPTY_STALE_TOKEN_ADDRESSES;
  const stalePrivateTokenAddressSet = useMemo(
    () => new Set(activeStaleTokenAddresses.map((address) => address.toLowerCase())),
    [activeStaleTokenAddresses]
  );
  const setActiveCotiSnapAesStatus = useCallback(
    (status: CotiSnapAesStatus, staleTokenAddresses: string[] = []) => {
      setWalletScopedSnapAesState((current) => {
        const next = createWalletScopedSnapAesState({
          provider: effectiveBrowserProvider,
          staleTokenAddresses,
          status,
          walletAddress: walletKey
        });
        // Fast refresh can preserve a state object created before
        // staleTokenAddresses was added. Treat that legacy shape as empty so
        // privacy status updates cannot crash an already-open OTC page.
        const currentStaleTokenAddresses = current?.staleTokenAddresses ?? EMPTY_STALE_TOKEN_ADDRESSES;
        const unchanged =
          current?.sessionKey === next.sessionKey &&
          current.walletKey === next.walletKey &&
          current.status === next.status &&
          currentStaleTokenAddresses.length === next.staleTokenAddresses.length &&
          currentStaleTokenAddresses.every((address, index) => address === next.staleTokenAddresses[index]);
        return unchanged ? current : next;
      });
    },
    [effectiveBrowserProvider, walletKey]
  );
  const isPrivateTokenSnapStale = useCallback(
    (tokenAddress: string): boolean =>
      (cotiSnapAesStatus === 'installed-aes-stale' ||
        cotiSnapAesStatus === 'key-mismatch' ||
        cotiSnapAesStatus === 'repair-needed') &&
      stalePrivateTokenAddressSet.has(tokenAddress.toLowerCase()),
    [cotiSnapAesStatus, stalePrivateTokenAddressSet]
  );
  const terminalRouteReturnSurface = route.view === 'trade' ? terminalReturnSurfaceRef.current : null;
  const routeSurfaceView = route.view === 'trade' ? terminalRouteReturnSurface : route.view;
  const routeView = route.view;
  const buildCurrentTradeSurfacePath = useCallback(
    (view: Parameters<typeof buildTradeSurfacePath>[0], tradeMode?: TradeEntryMode) =>
      buildTradeSurfacePath(view, route.routeFamily, tradeMode),
    [route.routeFamily]
  );
  const tradeFilterRouteScope: TradeFilterRouteScope =
    routeSurfaceView === 'mine' ? 'mine' : routeSurfaceView === 'public' ? 'desk' : null;
  const previousTradeFilterRouteScopeRef = useRef<TradeFilterRouteScope>(tradeFilterRouteScope);
  useEffect(() => {
    if (route.view === 'trade' && route.tradeId === null && !route.linkV2Reference) {
      setEmptyTerminalDrawerOpen(true);
      return;
    }
    if (route.view === 'trade' || route.view === 'create' || route.view === 'counter') {
      setEmptyTerminalDrawerOpen(false);
    }
  }, [route.linkV2Reference, route.tradeId, route.view]);
  const routeTradeId = route.tradeId;
  const routeEscrowContract = route.escrowContract;
  const routeAccessSecret = route.accessSecret;
  const flushQueuedTradeDataRefreshRef = useRef<() => void>(() => {});
  const storedRouteAccessSecret =
    routeTradeId !== null
      ? resolveKnownTradeAccessSecret(routeTradeId, routeEscrowContract)
      : '';
  const resolvedRouteAccessSecret = routeAccessSecret || storedRouteAccessSecret;
  const routeError = route.routeError;
  const { getTradeWalletFlowInput, runTradeWalletPromptFlow } = useP2PTradeWalletPromptFlow({
    chainId,
    effectiveBrowserProvider,
    flushQueuedTradeDataRefreshRef,
    selectedWalletId,
    sharedBrowserWalletId: sharedWalletSession?.browserWalletId,
    sharedRunWalletTransactionFlow: sharedWalletActions?.runWalletTransactionFlow,
    walletAddress: walletKey
  });
  const directTradeRecipientNormalized = directTradeRecipient.trim();
  const directTradeRecipientIsValid =
    directTradeRecipientNormalized.length > 0 && isWalletAddress(directTradeRecipientNormalized);

  useEffect(() => {
    if (preferredBrowserWalletId && !walletKey && !connectingWalletId) {
      setSelectedWalletId(preferredBrowserWalletId);
    }
  }, [connectingWalletId, preferredBrowserWalletId, walletKey]);

  useEffect(() => {
    let cancelled = false;
    const provider = effectiveBrowserProvider;

    if (sharedWalletActionsAvailable) {
      const sharedStatus: CotiSnapAesStatus = sharedWalletAesHealth?.status === 'key-mismatch'
        ? 'key-mismatch'
        : sharedWalletAesHealth?.status === 'repair-needed'
          ? 'repair-needed'
          : walletHasAes
            ? 'installed-aes-ready'
            : 'unknown';
      if (cotiSnapAesStatus !== sharedStatus) {
        setActiveCotiSnapAesStatus(sharedStatus);
      }
      return () => {
        cancelled = true;
      };
    }

    if (!walletAddress) {
      if (cotiSnapAesStatus !== 'unknown') {
        setActiveCotiSnapAesStatus('unknown');
      }
      return () => {
        cancelled = true;
      };
    }

    if (walletHasAes || !provider) {
      if (
        cotiSnapAesStatus !== 'installed-aes-stale' &&
        cotiSnapAesStatus !== 'key-mismatch' &&
        cotiSnapAesStatus !== 'repair-needed'
      ) {
        setActiveCotiSnapAesStatus(walletHasAes ? 'installed-aes-ready' : 'unknown');
      }
      return () => {
        cancelled = true;
      };
    }

    getCotiSnapAesStatus(provider)
      .then((status) => {
        if (!cancelled) {
          setActiveCotiSnapAesStatus(status);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setActiveCotiSnapAesStatus('error');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    cotiSnapAesStatus,
    effectiveBrowserProvider,
    setActiveCotiSnapAesStatus,
    sharedWalletActionsAvailable,
    sharedWalletAesHealth?.status,
    walletAddress,
    walletHasAes
  ]);

  useEffect(() => {
    const provider = effectiveBrowserProvider;
    if (
      sharedWalletActionsAvailable ||
      !provider ||
      !walletAddress ||
      !walletKey ||
      walletHasAes ||
      chainId !== COTI_NETWORK.chainIdDecimal
    ) {
      return;
    }

    const storedOnboardInfo = readFallbackAesSessionOnboardInfo(walletAddress, provider);
    if (!storedOnboardInfo?.aesKey) {
      return;
    }

    setOnboardInfoByAddress((previous) =>
      mergeOnboardInfoByAddress(previous, walletKey, storedOnboardInfo)
    );
    const cachedSigner = signerCacheRef.current[walletKey];
    if (cachedSigner) {
      cachedSigner.setUserOnboardInfo(mergeOnboardInfo(cachedSigner.getUserOnboardInfo(), storedOnboardInfo));
    }
    setActiveCotiSnapAesStatus('installed-aes-ready');
    sharedWalletSession?.onWalletAesHealthChange?.(
      walletAddress,
      buildWalletAesHealthState({
        status: 'ready-unverified',
        walletAddress
      })
    );
  }, [
    chainId,
    effectiveBrowserProvider,
    setActiveCotiSnapAesStatus,
    sharedWalletActionsAvailable,
    sharedWalletSession,
    walletAddress,
    walletHasAes,
    walletKey
  ]);

  useEffect(() => {
    const sharedAddress = sharedWalletSession?.walletAddress.trim() ?? '';
    const sharedWalletKey = sharedAddress.toLowerCase();
    const sharedOnboardInfo = sharedWalletSession?.sessionOnboardInfo[sharedWalletKey];
    const mergeSharedOnboardInfo = () => {
      if (!sharedOnboardInfo) {
        return;
      }
      const mergedOnboardInfo = mergeOnboardInfo(onboardInfoByAddress[sharedWalletKey], sharedOnboardInfo);
      if (!onboardInfoEqual(onboardInfoByAddress[sharedWalletKey], mergedOnboardInfo)) {
        setOnboardInfoByAddress((previous) =>
          mergeOnboardInfoByAddress(previous, sharedWalletKey, sharedOnboardInfo)
        );
      }
      signerCacheRef.current[sharedWalletKey]?.setUserOnboardInfo(sharedOnboardInfo);
    };

    if (sharedWalletActionsAvailable && sharedWalletSession?.activeSignerSource === 'metamask') {
      if (sharedAddress) {
        mergeSharedOnboardInfo();
      }
      if (sharedWalletSession.browserWalletId) {
        saveWalletPreference({ kind: 'browser', browserWalletId: sharedWalletSession.browserWalletId });
      }
      return;
    }
    if (!sharedAddress) {
      if (sharedWalletSession && walletAddress && !connectingWalletId) {
        if (isWalletTransactionFlowActive(getTradeWalletFlowInput())) {
          recordWalletTransactionFlowStage(getTradeWalletFlowInput(), 'trading-shared-empty-ignored');
          return;
        }
        providerRef.current = null;
        signerCacheRef.current = {};
        setWalletAddress('');
        setChainId(null);
        setConnectedWalletLabel('Wallet');
        setSelectedWalletId('');
        setWalletError('');
      }
      return;
    }
    const sharedBrowserIsNotLocal =
      !sharedWalletActionsAvailable &&
      sharedWalletSession?.activeSignerSource === 'metamask' &&
      Boolean(sharedWalletSession.browserProvider) &&
      (
        providerRef.current !== sharedWalletSession.browserProvider ||
        walletKey !== sharedWalletKey
      );
    const shouldApplySharedWallet = !walletAddress || sharedBrowserIsNotLocal;

    if (sharedAddress && sharedWalletKey === walletKey) {
      mergeSharedOnboardInfo();
    }

    if (
      !sharedAddress ||
      !shouldApplySharedWallet ||
      connectingWalletId
    ) {
      return;
    }

    if (
      !sharedWalletActionsAvailable &&
      sharedWalletSession?.activeSignerSource === 'metamask' &&
      sharedWalletSession.browserProvider
    ) {
      providerRef.current = sharedWalletSession.browserProvider;
      signerCacheRef.current = {};
      setWalletAddress(sharedAddress);
      setChainId(sharedWalletSession.chainId);
      setConnectedWalletLabel(sharedWalletSession.browserWalletLabel || 'Browser wallet');
      if (sharedWalletSession.browserWalletId) {
        setSelectedWalletId(sharedWalletSession.browserWalletId);
        saveWalletPreference({ kind: 'browser', browserWalletId: sharedWalletSession.browserWalletId });
      }
      mergeSharedOnboardInfo();
      setWalletError('');
    }
  }, [
    connectingWalletId,
    getTradeWalletFlowInput,
    onboardInfoByAddress,
    sharedWalletSession?.activeSignerSource,
    sharedWalletSession?.browserProvider,
    sharedWalletSession?.browserWalletId,
    sharedWalletSession?.browserWalletLabel,
    sharedWalletSession?.chainId,
    sharedWalletSession?.sessionOnboardInfo,
    sharedWalletSession?.walletAddress,
    sharedWalletActionsAvailable,
    walletAddress,
    walletKey
  ]);

  const toggleTradeRateDirection = useCallback((tradeId: number, escrowContract?: string) => {
    const key = buildTradeSnapshotKey(tradeId, escrowContract);
    setReversedRateTradeIds((current) => ({
      ...current,
      [key]: !current[key]
    }));
  }, []);

  const toggleMakerControls = useCallback((surface: MakerControlsSurface, tradeKey: string) => {
    const controlsKey = buildMakerControlsKey(surface, tradeKey);
    setExpandedMakerControls((current) => ({
      ...current,
      [controlsKey]: !current[controlsKey]
    }));
  }, []);

  const renderTradeConversationButton = useCallback(
    (snapshot: TradeSnapshot, shareUrl?: string, accessSecret?: string): ReactNode => {
      if (!onOpenTradeConversation) {
        return null;
      }

      const target = resolveTradeChatTarget(snapshot, walletKey);
      const isMaker = Boolean(walletKey && snapshot.maker.toLowerCase() === walletKey);
      const label = target
        ? target.role === 'maker'
          ? 'Message maker'
          : 'Message taker'
        : !walletKey
          ? 'Connect wallet'
          : isMaker
            ? 'No peer yet'
            : 'Message unavailable';
      const title = target
        ? `Open chat with ${target.role}`
        : !walletKey
          ? 'Connect a wallet before opening a trade chat.'
          : isMaker
            ? 'This trade has no fixed peer yet. Share the trade link instead.'
            : 'This trade participant is unavailable.';

      return (
        <AppTooltip text={title}>
          <button
            type="button"
            className="p2p-terminal-share p2p-terminal-message"
            onClick={() => {
              if (!target) {
                return;
              }
              const terminalPath = buildTradeTerminalPath(snapshot.tradeId, accessSecret || undefined, snapshot.escrowContract);
              onOpenTradeConversation(
                target.address,
                buildLinkedTradeContext({
                  counterpartyAddress: target.address,
                  shareUrl,
                  snapshot,
                  source: 'terminal',
                  terminalPath
                })
              );
            }}
            disabled={!target}
          >
            {label}
          </button>
        </AppTooltip>
      );
    },
    [onOpenTradeConversation, walletKey]
  );

  const getTradeSigner = useP2PTradeSigner({
    chainId,
    sharedGetSigner: sharedWalletActions?.getSigner,
    walletAddress
  });

  const getTradeSignerForWallet = useCallback(
    async (targetWalletAddress: string, requireAes: boolean): Promise<TradeSigner> => {
      const targetKey = targetWalletAddress.trim().toLowerCase();
      if (!targetKey || targetKey === walletKey) {
        return getTradeSigner(requireAes);
      }

      const ownerAccount = walletReadAccounts.find(
        (account) => account.role === 'owner' && account.key === targetKey
      );
      if (!ownerAccount) {
        throw new Error('This trade action requires a wallet that is not connected.');
      }
      const signer = await sharedWalletActions?.getOwnerSigner?.(requireAes);
      if (!signer || signer.address.toLowerCase() !== targetKey) {
        throw new Error('The connected owner wallet changed. Reopen this trade and try again.');
      }
      return signer;
    },
    [
      getTradeSigner,
      sharedWalletActions,
      walletKey,
      walletReadAccounts
    ]
  );

  const walletBalanceRefreshSessionKey = useMemo(
    () =>
      [
        walletKey || 'no-wallet',
        chainId ?? 'no-chain',
        selectedWalletId || 'browser',
        walletHasAes ? 'aes' : 'locked'
      ].join(':'),
    [chainId, selectedWalletId, walletHasAes, walletKey]
  );

  const tradeFeeEscrowContract = useMemo(() => resolveTradeComposerEscrowContract({
    editingEscrowContract: editingTrade?.escrowContract,
    countering: Boolean(counterParentTrade),
    hidePrivateLiquidity: tradeHidePrivateLiquidity,
    visibility: tradeVisibility,
    privateEscrowContract: PRIVATE_TRADE_ESCROW_CONTRACT_ADDRESS,
    publicEscrowContract: TRADE_ESCROW_CONTRACT_ADDRESS
  }), [
    counterParentTrade,
    editingTrade,
    tradeHidePrivateLiquidity,
    tradeVisibility
  ]);

  const {
    clearWalletBalances,
    customTradeTokenInfoByAddress,
    loadCustomTokenInfo,
    nativeBalanceWei,
    privateRewardTokenBalanceState,
    privateRewardTokenBalanceWei,
    privateRewardTokenDecimals,
    privateRewardTokenSymbol,
    refreshWalletBalances,
    rewardTokenBalanceWei,
    rewardTokenDecimals,
    rewardTokenSymbol,
    tradeRequiredFeeWei
  } = useP2PTradeTokenData({
    balanceRefreshSessionKey: walletBalanceRefreshSessionKey,
    getTradeSigner,
    tradeOfferCustomTokenAddress,
    tradeOfferTokenSelection,
    tradeRequestCustomTokenAddress,
    tradeRequestTokenSelection,
    tradeFeeEscrowContract,
    tradeRequiredFeeOverrideWei: OTC_V2_DEPLOYMENT_CATALOG.status === 'active' ? 0n : undefined,
    walletAddress,
    walletHasAes,
    walletKey
  });
  const ensureOtcV2TokenInfo = useCallback(
    // V2 list refreshes are background reconciliation. Keep the last verified
    // token metadata visible while it is revalidated so order cards do not
    // disappear and reappear on every sync cycle.
    (request: Parameters<typeof loadCustomTokenInfo>[0]) => loadCustomTokenInfo(
      request,
      { ...OTC_V2_BACKGROUND_TOKEN_INFO_LOAD_OPTIONS, metadataOnly: true }
    ),
    [loadCustomTokenInfo]
  );
  const linkActivity = useLinkTradeV2Activity({ runtime: sharedWalletSession?.otcV2ActionRuntime?.link, ownerAddress: walletKey,
    enabled: route.view === 'mine' && walletHasAes, ensureTokenInfo: ensureOtcV2TokenInfo });
  const counterActivity = useCounterTradeV2Activity({ runtime: sharedWalletSession?.otcV2ActionRuntime?.counter, ownerAddress: walletKey,
    enabled: route.view === 'mine' && walletHasAes, ensureTokenInfo: ensureOtcV2TokenInfo });
  const otcV2SetupError = sharedWalletSession?.otcV2RuntimeError ?? '';
  const initializingOtcV2Actions = Boolean(sharedWalletSession && walletKey && onCotiNetwork &&
    OTC_V2_DEPLOYMENT_CATALOG.status === 'active' && !sharedWalletSession.otcV2ActionRuntime && !otcV2SetupError);
  const participantRuntime = sharedWalletSession?.otcV2ActionRuntime ?? null;
  // Each activity hook reads one bounded step before canonical history can proceed.
  const participantReadPassPending = isP2PParticipantReadPassPending({
    selected: route.view === 'mine', privacyReady: walletHasAes,
    setupPending: initializingOtcV2Actions, setupError: otcV2SetupError,
    sources: [participantRuntime?.link ? linkActivity : null, participantRuntime?.counter ? counterActivity : null]
  });
  const otcV2DataScopeKey = buildOtcV2DataScopeKey({
    deploymentFingerprint: OTC_V2_DEPLOYMENT_CATALOG.status === 'active'
      ? OTC_V2_DEPLOYMENT_CATALOG.fingerprint
      : OTC_V2_DEPLOYMENT_CATALOG.status,
    walletAddress,
    walletKey
  });
  const routeOneOffReference = useMemo(() => {
    if (routeTradeId === null || !routeEscrowContract || !chainId) return undefined;
    const deployment = OTC_V2_DEPLOYMENT_CATALOG.status === 'active'
      ? findOtcV2Deployment(OTC_V2_DEPLOYMENT_CATALOG, OTC_V2_DEPLOYMENT_CATALOG.chainId, routeEscrowContract) : undefined;
    if (!deployment || !['standard-v2', 'private-v2', 'direct-v2'].includes(deployment.protocol)) return undefined;
    return { chainId: String(chainId), contractAddress: routeEscrowContract, orderId: String(routeTradeId) };
  }, [chainId, routeEscrowContract, routeTradeId]);
  const {
    activeOneOffV2Trades,
    loadingOneOffV2Trades,
    loadingPublicOneOffV2Trades,
    oneOffV2DiscoverySettled,
    oneOffV2PublicDiscoverySettled,
    publicOneOffV2TradesError,
    myOneOffV2Trades,
    oneOffV2TradesError,
    refreshOneOffV2Trades,
    refreshPublicOneOffV2Trades,
    referencedTrade,
    referencedTradeError,
    loadingReferencedTrade,
    readReferencedTrade
  } = useOneOffTradeV2Data({
    runtime: sharedWalletSession?.otcV2ReadRuntime ?? sharedWalletSession?.otcV2ActionRuntime,
    walletAddress,
    dataScopeKey: otcV2DataScopeKey,
    privateReadsEnabled: walletHasAes,
    includePublicDiscovery: route.view !== 'mine',
    onInitialDiscoverySettled: onInitialOwnerDiscoverySettled,
    tokenInfoByKey: customTradeTokenInfoByAddress,
    ensureTokenInfo: ensureOtcV2TokenInfo,
    reference: routeOneOffReference
  });
  const selectedMineTrade = route.view === 'mine'
    ? myOneOffV2Trades.find(trade => getSnapshotKey(trade) === selectedMyTradeDetailKey)
    : undefined;
  const selectedMineHistoryContract = selectedMineTrade?.escrowContract;
  const knownOwnerTrades = useMemo(() => new Set(myOneOffV2Trades.flatMap(({ escrowContract, tradeId }) =>
    escrowContract ? [p2pSyncTradeKey({ escrowContract, tradeId })] : [])), [myOneOffV2Trades]);
  const historyContractAddresses = useMemo(() => {
    const catalog = OTC_V2_DEPLOYMENT_CATALOG;
    if (catalog.status !== 'active') return undefined;
    // Default discovery stays current. An old link or selected owner order
    // loads that exact deployment's history without a market-wide backfill.
    if (routeOneOffReference) return [routeOneOffReference.contractAddress];
    if (selectedMineHistoryContract) return [selectedMineHistoryContract];
    return (['standard-v2', 'private-v2', 'direct-v2'] as const).map(protocol =>
      catalog.deployments[protocol].manifest.contractAddress);
  }, [route.view, routeEscrowContract, routeOneOffReference, selectedMineHistoryContract]);
  const {
    loadingOtcTradeHistoryV2,
    initialOtcTradeHistoryV2Pending,
    otcTradeHistoryV2Error,
    otcTradeHistoryV2LifecycleEvents,
    otcTradeHistoryV2Rows,
    hasMoreOtcTradeHistoryV2,
    completeOtcTradeHistoryV2,
    loadOlderOtcTradeHistoryV2,
    refreshOtcTradeHistoryV2
  } = useOtcTradeHistoryV2Data(sharedWalletSession?.otcV2Runtime, otcV2DataScopeKey, historyContractAddresses, walletHasAes,
    shouldLoadP2PTradeHistory({ view: route.view, publicDiscoverySettled: oneOffV2PublicDiscoverySettled,
      ownerDiscoverySettled: oneOffV2DiscoverySettled, selectedTrade: Boolean(routeOneOffReference || selectedMineHistoryContract),
      setupFailed: Boolean(otcV2SetupError), participantReadPassPending }));
  const {
    combinedBalanceByAssetKey,
    pWispFooterBalanceState,
    resolveFundingBalanceForAsset
  } = useP2PTradingBalances({
    customTradeTokenInfoByAddress,
    isPrivateTokenSnapStale,
    nativeBalanceWei,
    privateRewardTokenBalanceState,
    privateRewardTokenBalanceWei,
    privateRewardTokenDecimals,
    privateRewardTokenSymbol,
    rewardTokenBalanceWei,
    rewardTokenDecimals,
    rewardTokenSymbol,
    walletKey
  });
  const refreshAllTradingBalances = useCallback(
    async (options?: Parameters<typeof refreshWalletBalances>[0]) => refreshWalletBalances(options),
    [refreshWalletBalances]
  );
  const ensureTradeFunding = useP2PTradeFundingPreflight({
    requestTradeActionConfirmation,
    resolveFundingBalanceForAsset
  });
  useEffect(() => {
    const previousWalletKey = previousWalletKeyRef.current;
    if (previousWalletKey === walletKey) {
      return;
    }
    if (
      sharedWalletActionsAvailable &&
      previousWalletKey &&
      !walletKey &&
      isWalletTransactionFlowActive({
        chainId,
        provider: effectiveBrowserProvider,
        providerKey: selectedWalletId,
        walletAddress: previousWalletKey
      })
    ) {
      recordWalletTransactionFlowStage(
        {
          chainId,
          provider: effectiveBrowserProvider,
          providerKey: selectedWalletId,
          walletAddress: previousWalletKey
        },
        'trading-wallet-clear-held'
      );
      return;
    }
    previousWalletKeyRef.current = walletKey;
    const provider = effectiveBrowserProvider;
    if (previousWalletKey) {
      clearCotiAesUnlockRequest(previousWalletKey, provider);
      clearFallbackAesSessionOnboardInfo(previousWalletKey);
    }
    if (walletKey) {
      clearCotiAesUnlockRequest(walletKey, provider);
      if (previousWalletKey) {
        clearFallbackAesSessionOnboardInfo(walletKey);
      }
    }
    signerCacheRef.current = {};
    setWalletScopedSnapAesState(null);
    clearWalletBalances();
    setCounterParentTrade(null);
    setEditingTrade(null);
    setSelectedMyTradeDetailKey('');
    setTerminalHistorySheetKey('');
    setExpandedMakerControls({});
    clearActionNotice();
    setTerminalFillInputSide('pay');
    setTerminalPayInput('');
    setTerminalBuyInput('');
    setHistoryLifecycleTxHashes({});
    setHistoryTransactionTxHashes({});
    setHistoryTransactionTimestamps({});
    const sharedWalletKey = sharedWalletSession?.walletAddress.trim().toLowerCase() ?? '';
    const sharedHasNextWalletAes = Boolean(
      walletKey &&
      sharedWalletKey === walletKey &&
      sharedWalletSession?.sessionOnboardInfo?.[walletKey]?.aesKey
    );
    if (!sharedHasNextWalletAes) {
      setOnboardInfoByAddress((previous) => {
        const next = { ...previous };
        if (previousWalletKey) {
          delete next[previousWalletKey];
        }
        if (walletKey) {
          delete next[walletKey];
        }
        return next;
      });
    }
  }, [
    clearWalletBalances,
    chainId,
    effectiveBrowserProvider,
    selectedWalletId,
    sharedWalletActionsAvailable,
    sharedWalletSession?.sessionOnboardInfo,
    sharedWalletSession?.walletAddress,
    walletKey
  ]);

  useEffect(() => {
    if (!walletKey || !sharedWalletAesHealth) {
      return;
    }
    if (sharedWalletAesHealth.status === 'repair-needed') {
      setActiveCotiSnapAesStatus('repair-needed');
      return;
    }
    if (sharedWalletAesHealth.status !== 'key-mismatch') {
      return;
    }
    const signer = signerCacheRef.current[walletKey];
    if (signer) {
      resetSignerOnboardInfoForFreshAes(signer);
    }
    setOnboardInfoByAddress((previous) => {
      const current = previous[walletKey];
      if (!current) {
        return previous;
      }
      return {
        ...previous,
        [walletKey]: resetOnboardInfoForFreshAes(current) ?? current
      };
    });
    setActiveCotiSnapAesStatus('key-mismatch');
  }, [setActiveCotiSnapAesStatus, sharedWalletAesHealth, walletKey]);

  const resolveTerminalAssetBalanceLabel = useTerminalAssetBalanceLabel({
    customTradeTokenInfoByAddress,
    nativeBalanceWei,
    pWispFooterBalanceState,
    rewardTokenBalanceWei,
    walletAddress
  });

  const isSupportedOtcV2Contract = useCallback((contract?: string): boolean => {
    if (!contract || OTC_V2_DEPLOYMENT_CATALOG.status !== 'active') return false;
    const deployment = findOtcV2Deployment(OTC_V2_DEPLOYMENT_CATALOG, OTC_V2_DEPLOYMENT_CATALOG.chainId, contract);
    return Boolean(deployment && ['standard-v2', 'private-v2', 'direct-v2'].includes(deployment.protocol));
  }, []);
  const routeUsesOtcV2 = isSupportedOtcV2Contract(routeEscrowContract);
  const routeHasUnsupportedContract = Boolean(routeEscrowContract && !routeUsesOtcV2);

  const mergeExactTradeSnapshots = useCallback((...groups: readonly TradeSnapshot[][]): TradeSnapshot[] => {
    const byKey = new Map<string, TradeSnapshot>();
    for (const snapshot of groups.flat()) {
      byKey.set(buildTradeSnapshotKey(snapshot.tradeId, snapshot.escrowContract), snapshot);
    }
    return Array.from(byKey.values());
  }, []);
  const discoveredMyTrades = myOneOffV2Trades;
  const myTrades = useMemo(
    () => approvedOffersDesignQa
      ? mergeExactTradeSnapshots(
          discoveredMyTrades,
          buildApprovedManagementQaTrades(walletAddress, approvedOffersQaCandidates)
        )
      : discoveredMyTrades,
    [
      approvedOffersDesignQa,
      approvedOffersQaCandidates,
      discoveredMyTrades,
      mergeExactTradeSnapshots,
      walletAddress
    ]
  );
  const publicTrades = activeOneOffV2Trades;
  const routeV2Trade = useMemo(() => {
    if (routeTradeId === null || !routeEscrowContract) return null;
    const key = buildTradeSnapshotKey(routeTradeId, routeEscrowContract);
    return [...myOneOffV2Trades, ...activeOneOffV2Trades].find(
      (snapshot) => buildTradeSnapshotKey(snapshot.tradeId, snapshot.escrowContract) === key
    ) ?? null;
  }, [activeOneOffV2Trades, myOneOffV2Trades, routeEscrowContract, routeTradeId]);
  const approvedOffersQaDetailTrade = approvedOffersDesignQa && routeTradeId !== null
    ? approvedOffersQaCandidates.find((candidate) => candidate.tradeId === routeTradeId)?.trade ?? null
    : null;
  const selectedDetailTrade = approvedOffersQaDetailTrade ?? (routeUsesOtcV2 ? (routeOneOffReference ? referencedTrade : routeV2Trade) : null);
  const detailTradeScopeKey = [walletKey, walletReadAccountsKey, walletHasAes ? 'unlocked' : 'locked', routeEscrowContract?.toLowerCase() ?? '', routeTradeId ?? '', selectedMyTradeDetailKey].join(':');
  const [detailTradeOverride, setDetailTradeOverride] = useState<{ scope: string; snapshot: TradeSnapshot } | null>(null);
  const detailTrade = detailTradeOverride?.scope === detailTradeScopeKey
    ? mergeTradeSnapshotEnrichment(selectedDetailTrade ?? detailTradeOverride.snapshot, detailTradeOverride.snapshot, walletKey)
    : selectedDetailTrade;
  const setDetailTrade = useCallback((update: SetStateAction<TradeSnapshot | null>) => {
    setDetailTradeOverride(current => {
      const prior = current?.scope === detailTradeScopeKey ? current.snapshot : selectedDetailTrade;
      const snapshot = typeof update === 'function' ? update(prior) : update;
      return snapshot ? { scope: detailTradeScopeKey, snapshot } : null;
    });
  }, [detailTradeScopeKey, selectedDetailTrade]);
  const mergeTradeSnapshot = useCallback((snapshot: TradeSnapshot) => {
    setDetailTrade(current => mergeTradeSnapshotEnrichment(snapshot, current, walletKey));
  }, [setDetailTrade, walletKey]);
  const [pageDetailTradeError, setPageDetailTradeError] = useState('');
  useEffect(() => setPageDetailTradeError(''), [detailTradeScopeKey]);
  const otcV2TradesError = otcV2SetupError || oneOffV2TradesError;
  const initializingOtcV2History = Boolean(sharedWalletSession && walletKey && onCotiNetwork &&
    OTC_V2_DEPLOYMENT_CATALOG.status === 'active' && !sharedWalletSession.otcV2Runtime && !otcV2SetupError);
  const initializingOtcV2Reads = initializingOtcV2Actions && !sharedWalletSession?.otcV2ReadRuntime;
  const loadingOtcV2Trades = initializingOtcV2History || initializingOtcV2Reads || loadingOneOffV2Trades;
  const routeUnsupportedError = routeHasUnsupportedContract
    ? 'This trade uses a contract that this App does not support.'
    : route.tradeMode === 'recurring' ? 'Recurring orders are not supported in this App.' : '';
  const detailTradeError = routeUnsupportedError || (approvedOffersQaDetailTrade
    ? ''
    : routeUsesOtcV2 ? (otcV2SetupError || (routeOneOffReference ? referencedTradeError : otcV2TradesError)) : routeError || pageDetailTradeError);
  const setDetailTradeError = setPageDetailTradeError;
  const loadingDetailTrade = approvedOffersQaDetailTrade
    ? false
    : routeUsesOtcV2 ? (!otcV2SetupError && (routeOneOffReference ? loadingReferencedTrade : loadingOtcV2Trades)) : false;
  const loadingMyTrades = loadingOtcV2Trades;
  const loadingPublicTrades = initializingOtcV2Reads || loadingPublicOneOffV2Trades;
  const foregroundReadPassPending = participantReadPassPending ||
    (route.view === 'mine' && walletHasAes && initialOtcTradeHistoryV2Pending);
  useEffect(() => {
    onParticipantReadPassChange?.(participantRuntime, foregroundReadPassPending);
    return () => onParticipantReadPassChange?.(participantRuntime, false);
  }, [onParticipantReadPassChange, participantRuntime, foregroundReadPassPending]);
  const myTradesError = otcV2TradesError;
  const publicTradesError = !walletKey ? P2P_WALLET_REQUIRED_MESSAGE
    : otcV2SetupError || publicOneOffV2TradesError || (!loadingPublicTrades && !oneOffV2PublicDiscoverySettled
      ? onCotiNetwork ? 'The current offer book is unavailable.' : 'Switch to the COTI network to load offers.'
      : '');
  const refreshMyTrades = useCallback(async () => {
    refreshOneOffV2Trades();
    refreshOtcTradeHistoryV2();
  }, [refreshOneOffV2Trades, refreshOtcTradeHistoryV2]);
  const refreshPublicTrades = refreshPublicOneOffV2Trades;
  const readTradeDetail = useCallback(async (tradeId: number, escrowContract?: string) => {
    if (!isSupportedOtcV2Contract(escrowContract) || !chainId) return null;
    return readReferencedTrade({ chainId: String(chainId), contractAddress: escrowContract!, orderId: String(tradeId) });
  }, [chainId, isSupportedOtcV2Contract, readReferencedTrade]);
  const refreshTradeDetail = useCallback(async (tradeId: number, escrowContract?: string) => {
    if (!isSupportedOtcV2Contract(escrowContract)) return null;
    return readTradeDetail(tradeId, escrowContract);
  }, [isSupportedOtcV2Contract, readTradeDetail]);

  const openPublicTradeCount = publicTrades.filter((trade) => trade.status === 'open').length;

  const {
    hashTradeAccessSecret,
    openTradeFromInput,
    resetSwapLinkedOrder
  } = useTradeTerminalLinkActions({
    lastAppliedSwapPinnedTradeKeyRef,
    openTrade,
    setDetailTradeError,
    setEmptyTerminalDrawerOpen,
    setSwapOrderLinkError,
    setSwapOrderLinkInput,
    setSwapPinnedTradeKey,
    setTradeLinkInput,
    showEmptyTradeRoute,
    tradeLinkInput
  });

  const {
    navigateDeskView,
    openEmptyTerminalPanel,
    openTradeSnapshot,
    restoreMobileDeskScroll,
    saveMobileDeskScroll
  } = useP2PTradeDeskNavigation({
    buildCurrentTradeSurfacePath,
    emptyTerminalDrawerOpen,
    isMobileNav,
    lastAppliedSwapPinnedTradeKeyRef,
    mobileDeskScrollRef,
    mobileTerminalReturnSurfaceRef,
    navigateToTradePath,
    openTrade,
    rememberTradeTerminalReturn,
    resolvedRouteAccessSecret,
    resetSwapLinkedOrder,
    resolveKnownTradeAccessSecret,
    route,
    routeSurfaceView,
    selectedMyTradeDetailKey,
    setDetailTrade,
    setEmptyTerminalDrawerOpen,
    setSelectedMyTradeDetailKey,
    setSwapPinnedTradeKey,
    setTerminalBuyInput,
    setTerminalFillInputSide,
    setTerminalHistorySheetKey,
    setTerminalPayInput,
    terminalReturnSurfaceRef
  });

  const {
    clearSwapPinnedOrder
  } = useOtcSwapRouteActions({
    lastAppliedSwapPinnedTradeKeyRef,
    navigateToTradePath,
    openTrade,
    resetSwapLinkedOrder,
    routeView: route.view,
    setDetailTradeError,
    setEmptyTerminalDrawerOpen,
    setSelectedMyTradeDetailKey,
    setSwapActionMode,
    setSwapBuyAmountInput,
    setSwapBuyTokenSelection,
    setSwapInputMode,
    setSwapOrderLinkError,
    setSwapOrderLinkInput,
    setSwapPinnedTradeKey,
    setSwapSellAmountInput,
    setSwapSellTokenSelection,
    setTradeActionError,
    swapActionMode,
    swapBuyAmountInput,
    swapBuyTokenSelection,
    swapOrderLinkError,
    swapOrderLinkInput,
    swapSellAmountInput,
    swapSellTokenSelection,
    terminalReturnSurfaceRef
  });

  useP2PTradeTerminalRouteEffects({
    activeTerminalSwapIntentRef,
    detailTrade,
    forgetTradeAccessSecret,
    hashTradeAccessSecret,
    rememberTradeAccessSecret,
    resolveKnownTradeAccessSecret,
    routeAccessSecret,
    routeEscrowContract: routeUsesOtcV2 ? routeEscrowContract : undefined,
    routeTradeId: routeUsesOtcV2 ? routeTradeId : null,
    routeView: route.view,
    setTerminalBuyInput,
    setTerminalFillInputSide,
    setTerminalHistorySheetKey,
    setTerminalPayInput,
    setTradeActionError,
    walletKey
  });

  const {
    ensureDistinctSwapTokenSelection,
    resolveSwapTokenSelection,
    swapBuyToken,
    swapBuyTokenKey,
    swapSellToken,
    swapSellTokenKey,
    swapTokenOptions,
    tradeComposerModel,
    tradeAuthoredReversePriceInput,
    tradeReversePriceError,
    tradeReversePriceInput,
    updateTradeOfferAmountInput,
    updateTradePriceInput,
    updateTradeRequestAmountInput,
    updateTradeReversePriceInput
  } = useP2PTradeComposerModel({
    combinedBalanceByAssetKey,
    creatingTrade,
    customTradeTokenInfoByAddress,
    editingVisibleTrade: Boolean(editingTrade && !editingTrade.hiddenLiquidity),
    hasCounterParentTrade: Boolean(counterParentTrade),
    nativeBalanceWei,
    onCotiNetwork,
    privateRewardTokenBalanceWei,
    privateRewardTokenDecimals,
    privateRewardTokenSymbol,
    rewardTokenBalanceWei,
    rewardTokenDecimals,
    rewardTokenSymbol,
    setSwapBuyAmountInput,
    setSwapBuyTokenSelection,
    setSwapInputMode,
    setSwapSellAmountInput,
    setSwapSellTokenSelection,
    setTradeOfferAmountInput,
    setTradePriceInput,
    setTradePricingEditedFields,
    setTradeRequestAmountInput,
    swapBuyTokenSelection,
    swapSellTokenSelection,
    tradeExpiryHoursInput,
    tradeFeeModeSelection,
    tradeHasNoExpiry,
    tradeHidePrivateLiquidity,
    tradeOfferAmountInput,
    tradeOfferCustomTokenAddress,
    tradeOfferTokenSelection,
    tradePriceInput,
    tradeRequestAmountInput,
    tradeRequestCustomTokenAddress,
    tradeRequestTokenSelection,
    tradeRequiredFeeWei,
    walletAddress
  });
  const tradeComposerPrivatePair = tradeComposerModel.selectedTradeOfferToken?.kind === 'private-erc20' ||
    tradeComposerModel.selectedTradeRequestToken?.kind === 'private-erc20';
  const tradeComposerSendContract = useMemo(() => resolveTradeComposerSendContract({
    editingEscrowContract: editingTrade?.escrowContract,
    countering: Boolean(counterParentTrade),
    visibility: tradeVisibility,
    privatePair: tradeComposerPrivatePair
  }), [counterParentTrade, editingTrade, tradeComposerPrivatePair, tradeVisibility]);
  const privateLiquidityTokenOptions = useMemo(
    () => swapTokenOptions.filter((option) => option.kindLabel === 'Private'),
    [swapTokenOptions]
  );
  const privateLiquidityPositionTokens = useMemo(
    () => privateLiquidityTokenOptions.flatMap((option) => {
      const token = resolveSwapTokenSelection(option.value);
      if (!token) return [];
      try {
        return [buildPrivateLiquidityPositionToken({ selection: option.value, token })];
      } catch {
        return [];
      }
    }),
    [privateLiquidityTokenOptions, resolveSwapTokenSelection]
  );
  const privateLiquidityManagedInventory = useMemo(() => {
    if (privateLiquidityOwnerData.status !== 'available' || !privateLiquidityOwnerData.inventory) {
      return { state: privateLiquidityOwnerData.status === 'unavailable' ? 'unavailable' : 'locked' } as const;
    }
    const selected = privateLiquidityData.model?.selection.status === 'manageable'
      ? privateLiquidityData.model.selection.position
      : undefined;
    const baseToken = selected
      ? privateLiquidityPositionTokens.find((token) => token.address === selected.baseToken)
      : undefined;
    const quoteToken = selected
      ? privateLiquidityPositionTokens.find((token) => token.address === selected.quoteToken)
      : undefined;
    if (!baseToken || !quoteToken) return { state: 'unavailable' } as const;
    return Object.freeze({
      state: 'available' as const,
      baseAmount: formatTokenAmount(BigInt(privateLiquidityOwnerData.inventory.baseAmount), baseToken.decimals, 8),
      quoteAmount: formatTokenAmount(BigInt(privateLiquidityOwnerData.inventory.quoteAmount), quoteToken.decimals, 8)
    });
  }, [
    privateLiquidityData.model,
    privateLiquidityOwnerData.inventory,
    privateLiquidityOwnerData.status,
    privateLiquidityPositionTokens
  ]);
  const privateLiquidityPositionAction = usePrivateLiquidityPositionAction({
    deployment: privateLiquidityData.deployment,
    walletReady: privateLiquidityWalletReady,
    walletActions: sharedWalletActions,
    requestConfirmation: requestTradeActionConfirmation,
    refresh: privateLiquidityData.refresh,
    onCreated: (positionId) => navigateToTradePath(buildPrivateLiquidityPositionPath(positionId))
  });
  const privateLiquidityHiddenIntentAction = usePrivateLiquidityHiddenIntentAction({
    deployment: privateLiquidityData.deployment,
    completeSnapshot: privateLiquidityData.completeSnapshot,
    walletReady: privateLiquidityWalletReady,
    walletActions: sharedWalletActions,
    requestConfirmation: requestTradeActionConfirmation,
    refresh: privateLiquidityData.refresh
  });
  const privateLiquidityHiddenIntentOwnerData = usePrivateLiquidityHiddenIntentOwnerData({
    active: route.view === 'mine' && route.privateLiquidityView === 'intents',
    deployment: privateLiquidityData.deployment,
    model: privateLiquidityData.model,
    walletAddress: privateLiquidityWalletAddress,
    walletReady: privateLiquidityWalletReady,
    walletActions: sharedWalletActions,
    privacyReadScope: privateLiquidityPrivacyReadScopeRef.current,
    refreshKey: privateLiquidityHiddenIntentAction.confirmed?.transactionHash ?? ''
  });

  useTradePricingSync({
    setTradeOfferAmountInput,
    setTradePriceInput,
    setTradePricingEditedFields,
    setTradeRequestAmountInput,
    tradeComposerModel,
    tradeOfferAmountInput,
    tradePriceInput,
    tradeAuthoredReversePriceInput,
    tradePricingEditedFields,
    tradeRequestAmountInput
  });

  const p2pReadsBusy = loadingPublicTrades || loadingMyTrades || loadingDetailTrade || loadingOtcTradeHistoryV2 ||
    initializingOtcV2Actions || linkActivity.busy || counterActivity.busy;
  const p2pReadBusyRef = useRef(false);
  p2pReadBusyRef.current = p2pReadsBusy;
  const hasActiveP2PRead = useCallback(() => p2pReadBusyRef.current, []);
  const { refreshTradeDataInBackground, scheduleP2PSync } = useP2PSyncQueue({
    flushQueuedTradeDataRefreshRef,
    getTradeWalletFlowInput,
    hasActiveListRefresh: hasActiveP2PRead,
    refreshAllTradingBalances,
    refreshMyTrades,
    refreshPublicTrades,
    refreshTradeDetail,
    routeEscrowContract: routeUsesOtcV2 ? routeEscrowContract : undefined,
    routeTradeId: routeUsesOtcV2 ? routeTradeId : null,
    routeView,
    walletAddress
  });
  useEffect(() => {
    if (!p2pReadsBusy) flushQueuedTradeDataRefreshRef.current();
  }, [p2pReadsBusy]);

  const {
    beginCounterTrade,
    beginEditTrade,
    clearCounterTrade,
    clearEditTrade,
    createTrade,
    startFreshTrade
  } = useP2PTradeComposerActions({
    buildCurrentTradeSurfacePath,
    buildTradeShareUrl,
    canEditPublicTrade,
    counterParentTrade,
    directTradeRecipientIsValid,
    directTradeRecipientNormalized,
    editingTrade,
    ensureTradeFunding,
    loadWalletBalances: () => {
      refreshTradeDataInBackground();
      return Promise.resolve();
    },
    mergeTradeSnapshot,
    navigateToTradePath,
    openTrade,
    refreshMyTrades: () => refreshMyTrades(),
    refreshPublicTrades: () => refreshPublicTrades(),
    runTradeWalletPromptFlow,
    setCounterParentTrade,
    setCreatedTradeId,
    setCreatedTradeLink,
    setCreatingTrade,
    setDetailTrade,
    setDirectTradeRecipient,
    setEditingTrade,
    setTradeActionError,
    setTradeExpiryHoursInput,
    setTradeHasNoExpiry,
    setTradeHidePrivateLiquidity,
    setTradeOfferAmountInput,
    setTradeOfferCustomTokenAddress,
    setTradeOfferTokenSelection,
    setTradeRequestAmountInput,
    setTradeRequestCustomTokenAddress,
    setTradeRequestTokenSelection,
    setTradeVisibility,
    tradeComposerModel,
    tradeHasNoExpiry,
    tradeHidePrivateLiquidity,
    tradeVisibility,
    walletAddress,
    walletKey,
    onActionNotice: pushActionNotice,
    otcV2ActionRuntime: sharedWalletSession?.otcV2ActionRuntime,
    refreshOneOffV2Trades
  });

  const startFreshOneOffTrade = useCallback(() => {
    setTradeCreateMode('one-off');
    setTradePriceInput('');
    setTradePricingEditedFields([]);
    startFreshTrade();
  }, [setTradeCreateMode, setTradePriceInput, setTradePricingEditedFields, startFreshTrade]);
  const cancelCounterCreate = useCallback(() => {
    clearCounterTrade();
    setTradeCreateMode('one-off');
    setTradeOfferAmountInput('');
    setTradeRequestAmountInput('');
    setTradePriceInput('');
    setTradePricingEditedFields([]);
    setTradeExpiryHoursInput(DEFAULT_TRADE_EXPIRY_HOURS);
    setTradeHasNoExpiry(false);
    navigateToTradePath(buildCurrentTradeSurfacePath('trade'));
  }, [buildCurrentTradeSurfacePath, clearCounterTrade, navigateToTradePath, setTradeCreateMode,
    setTradeExpiryHoursInput, setTradeHasNoExpiry, setTradeOfferAmountInput, setTradePriceInput,
    setTradePricingEditedFields, setTradeRequestAmountInput]);

  const resolveSwapPairSelectionsForTrade = useOtcSwapPairSelections({
    swapActionMode,
    tradeTokenOptions: tradeComposerModel.tradeTokenOptions
  });

  const resolveTradeActionWalletAddress = useCallback(
    (snapshot: TradeSnapshot, action: 'accept' | 'cancel' | 'decline' | 'fill'): string => {
      return resolveTradeActionWalletAddressForScope({
        action,
        fallbackAddress: walletKey,
        readAccounts: walletReadAccounts,
        trade: snapshot
      });
    },
    [walletKey, walletReadAccounts]
  );

  const {
    acceptTrade,
    cancelTrade,
    changePrivateBookBudgetVisibility,
    declineTrade,
    partialFillTrade,
    processingTradeActionId
  } = useP2PTradeActions({
    ensureTradeFunding,
    getTradeSigner,
    getTradeSignerForWallet,
    mergeTradeSnapshot,
    openTrade,
    rememberTradeTerminalReturn,
    refreshTradeDataInBackground,
    readTradeDetail,
    resolveKnownTradeAccessSecret,
    rememberTradeAccessSecret,
    resolvedRouteAccessSecret,
    routeEscrowContract: routeUsesOtcV2 ? routeEscrowContract : undefined,
    routeTradeId: routeUsesOtcV2 ? routeTradeId : null,
    runTradeWalletPromptFlow,
    setTradeActionError,
    walletAddress,
    resolveActionWalletAddress: resolveTradeActionWalletAddress,
    onActionNotice: pushActionNotice,
    otcV2ActionRuntime: sharedWalletSession?.otcV2ActionRuntime,
    refreshOneOffV2Trades
  });

  const tradeOrderCardProps: TradeOrderCardProps = {
    routeView: route.view,
    walletAddress,
    walletKey,
    walletReadAccounts,
    reversedRateTradeIds,
    lastCopiedKey,
    openTradeSnapshot,
    toggleTradeRateDirection,
    resolveKnownTradeAccessSecret,
    buildTradeShareUrl,
    copyWithFeedback,
    canonicalV2Rows: otcTradeHistoryV2Rows
  };
  const terminalHistoryConfigParams: TerminalHistoryConfigParams = {
    walletAddress,
    walletReadAccounts,
    historyLifecycleTxHashes,
    historyTransactionTxHashes,
    historyTransactionTimestamps,
    swapFillNotes: ownSwapFillNotes,
    getTransactionLinkFeedbackProps,
    canonicalV2Rows: otcTradeHistoryV2Rows,
    canonicalV2LifecycleEvents: otcTradeHistoryV2LifecycleEvents,
    canonicalV2Loading: loadingOtcTradeHistoryV2,
    canonicalV2Complete: completeOtcTradeHistoryV2,
    canonicalV2HasMore: hasMoreOtcTradeHistoryV2,
    onLoadOlderCanonicalV2History: loadOlderOtcTradeHistoryV2,
    canonicalV2Error: otcV2SetupError || otcTradeHistoryV2Error
  };
  useP2PRealtimeSync({
    chainId,
    getTradeWalletFlowInput,
    knownOwnerTrades,
    routeEscrowContract: selectedMineTrade?.escrowContract ?? (routeUsesOtcV2 ? routeEscrowContract : undefined),
    routeTradeId: selectedMineTrade?.tradeId ?? (routeUsesOtcV2 ? routeTradeId : null),
    routeView,
    scheduleP2PSync,
    walletAddress
  });

  const tradingHeaderDisabled = creatingTrade || Boolean(processingTradeActionId) ||
    Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy) || Boolean(tradeActionConfirmation) ||
    privateLiquidityPositionAction.busy || privateLiquidityHiddenIntentAction.busy ||
    isWalletTransactionFlowActive(getTradeWalletFlowInput());
  const {
    openLimitOrderFromSwapPair,
    navigateTradeView,
  } = useP2PTradeEntryNavigation({
    navigateDeskView,
    isEntryBlocked: () => tradingHeaderDisabled || isWalletTransactionFlowActive(getTradeWalletFlowInput()),
    hasTradeDraft: Boolean(editingTrade || counterParentTrade || tradeOfferAmountInput || tradeRequestAmountInput ||
      tradePriceInput || tradeOfferCustomTokenAddress || tradeRequestCustomTokenAddress || directTradeRecipient ||
      tradeVisibility !== 'public' || tradeHasNoExpiry || tradeExpiryHoursInput !== DEFAULT_TRADE_EXPIRY_HOURS ||
      (tradeComposerModel.canHidePrivateLiquidity && !tradeHidePrivateLiquidity) || createPairEdited),
    onPrefillMarketPair: () => {
      setCreateBaseIsOffer(false);
      setCreatePairEdited(false);
      setTradeHidePrivateLiquidity([swapSellTokenSelection, swapBuyTokenSelection]
        .some(selection => resolveTradePresetKind(selection) === 'private-erc20'));
    },
    routeTradeMode: route.tradeMode,
    routeView: route.view,
    setTradeActionError,
    setTradeCreateMode,
    setTradeOfferCustomTokenAddress,
    setTradeOfferTokenSelection,
    setTradeRequestCustomTokenAddress,
    setTradeRequestTokenSelection,
    startFreshOneOffTrade,
    swapActionMode,
    swapBuyTokenSelection,
    swapSellTokenSelection
  });
  const activeSwapVenue = route.swapVenue ?? 'otc';
  const isDexProduct = route.tradeProduct === 'dex';
  const tradeViewTabs = (
    <div className="p2p-product-navigation">
      {isDexProduct ? (
        <DexViewTabs
          activeView={
            routeSurfaceView === 'agent'
              ? 'agent'
              : routeSurfaceView === 'pools'
                ? route.privateLiquidityView === 'mine'
                  ? 'positions'
                  : 'strategies'
                : 'swap'
          }
          onSelect={(view) => onOpenInternalAppLink?.(view === 'swap' ? '/dex' : `/dex/${view}`)}
        />
      ) : (
        <TradeViewTabs
          onNavigateDeskView={navigateTradeView}
          routeSurfaceView={routeSurfaceView}
          routeView={route.view}
        />
      )}
    </div>
  );
  const publicOpenTrades = useMemo(
    () => publicTrades.filter((trade) => trade.status === 'open'),
    [publicTrades]
  );
  const {
    changeSwapActionMode,
    swapBestQuote,
    swapDisplayBaseToken,
    swapDisplayQuoteToken,
    swapInputAmountWei,
    swapLinkedActionModes,
    swapMarketBuyQuote,
    swapMarketSellQuote,
    swapPinnedTrade
  } = useOtcSwapQuoteState({
    detailTrade,
    lastAppliedSwapPinnedTradeKeyRef,
    lastSyncedRouteSwapTradeKeyRef,
    myTrades,
    publicOpenTrades,
    resolveSwapPairSelectionsForTrade,
    routeView: route.view,
    setSwapActionMode,
    setSwapBuyAmountInput,
    setSwapBuyTokenSelection,
    setSwapInputMode,
    setSwapPinnedTradeKey,
    setSwapSellAmountInput,
    setSwapSellTokenSelection,
    swapActionMode,
    swapBuyAmountInput,
    swapBuyToken,
    swapBuyTokenSelection,
    swapInputMode,
    swapPinnedTradeKey,
    swapSellAmountInput,
    swapSellToken,
    swapSellTokenSelection,
    terminalReturnSurfaceRef
  });
  const {
    canOpenMyTradeTerminal,
    filteredPublicTrades,
    mobileTradeFiltersOpen,
    myOpenTrades,
    myTradeGroupOptions,
    receivedOpenTradeOffers,
    resetTradeDeskFilters,
    selectedMyTradeDetail,
    selectedMyTradeGroup,
    setMobileTradeFiltersOpen,
    setTradePairFilter,
    setTradeSearchInput,
    setTradeSortMode,
    setTradeTypeFilter,
    tradePairFilter,
    tradeSearchInput,
    tradeSortMode,
    tradeTypeFilter,
    walletTradeHistory
  } = useTradeDeskLists({
    myTradeGroupView,
    myTrades,
    publicOpenTrades,
    selectedMyTradeDetailKey,
    walletAddress,
    walletReadAccounts
  });

  const openMyTradeTerminal = useTradeDeskSelectionActions({
    canOpenMyTradeTerminal,
    previousTradeFilterRouteScopeRef,
    resetTradeDeskFilters,
    saveMobileDeskScroll,
    selectedMyTradeDetail,
    selectedMyTradeDetailKey,
    selectedMyTradeGroupId: selectedMyTradeGroup.id,
    setEmptyTerminalDrawerOpen,
    setSelectedMyTradeDetailKey,
    setTerminalBuyInput,
    setTerminalFillInputSide,
    setTerminalHistorySheetKey,
    setTerminalPayInput,
    setTradeActionError,
    tradeFilterRouteScope
  });
  const {
    activeAdvancedTradeFilterCount,
    clearTradeDeskFilters,
    createDeskIdentity,
    hasActiveDeskFilters,
    tradeDeskIdentity,
    tradeSearchPlaceholder,
    tradeSearchSummary,
    tradeTypeFilterOptions
  } = useTradeDeskViewModel({
    counterParentTrade,
    editingTrade,
    filteredPublicTradeCount: filteredPublicTrades.length,
    myTrades,
    openPublicTradeCount,
    publicOpenTrades,
    resetTradeDeskFilters,
    routeSurfaceView,
    selectedMyTradeGroupLabel: selectedMyTradeGroup.label,
    selectedMyTradeGroupTradeCount: selectedMyTradeGroup.trades.length,
    tradePairFilter,
    tradeSearchInput,
    tradeSortMode,
    tradeTypeFilter,
    walletAddress
  });
  const emptyTerminalOpen =
    (route.view === 'trade' && !route.tradeId && !route.linkV2Reference) ||
    (emptyTerminalDrawerOpen && (route.view === 'public' || route.view === 'mine'));
  const offersTerminalOpen =
    !isMobileNav &&
    (routeSurfaceView === 'swap' || routeSurfaceView === 'public') &&
    activeSwapVenue === 'otc' &&
    route.view !== 'create' &&
    route.view !== 'counter';
  const desktopCreateOffersOpen = !isMobileNav && route.view === 'create' && activeSwapVenue === 'otc';
  const counterRoot = sharedWalletSession?.otcV2ActionRuntime?.counter;
  useEffect(() => { setCounterSelection(null); }, [walletKey, walletHasAes, counterRoot, myTradeGroupView, route.view]);
  useEffect(() => {
    if (!counterSelection) return;
    let current = true;
    setCounterResolved(null);
    counterHeadingRef.current?.focus();
    void resolveCounterActivityRuntime(counterSelection.root, counterSelection.reference, () => current).then(target => {
      if (current) setCounterResolved({ selection: counterSelection, target });
    }).catch(() => { if (current) setCounterResolved({ selection: counterSelection, error: 'Counter details could not be loaded for this contract.' }); });
    return () => { current = false; };
  }, [counterSelection]);
  const counterRows = counterSelection?.lifecycle === 'active' ? counterActivity.snapshot?.orders : counterActivity.snapshot?.history;
  const currentCounterSelection = route.view === 'mine' && walletHasAes && isCounterActivitySelectionCurrent(counterSelection, {
    root: counterRoot, wallet: walletKey, group: myTradeGroupView, lifecycle: myTradeGroupView === 'history' ? 'history' : 'active', rows: counterRows
  }) ? counterSelection : null;
  useEffect(() => { setCounterSelection(null); }, [tradeSearchInput, tradePairFilter, tradeTypeFilter]);
  useEffect(() => { if (counterSelection && counterActivity.snapshot && !currentCounterSelection) setCounterSelection(null); }, [counterSelection, counterActivity.snapshot, currentCounterSelection]);
  const myTradeTerminalOpen = route.view === 'mine' && !emptyTerminalOpen && Boolean(selectedMyTradeDetail || currentCounterSelection);
  const myTradesSelectionEmpty = !isMobileNav && route.view === 'mine' && !selectedMyTradeDetail && !currentCounterSelection;
  const currentTradePairLabel = `${swapBuyToken?.symbol ?? 'Base'}/${swapSellToken?.symbol ?? 'Quote'}`;
  const currentTradePairFilterKey = [swapBuyToken?.symbol, swapSellToken?.symbol]
    .filter((symbol): symbol is string => Boolean(symbol))
    .map((symbol) => symbol.trim().toUpperCase())
    .sort()
    .join('/');
  const terminalPanelOpen = !route.privateLiquidityView && activeSwapVenue !== 'private-liquidity' &&
    (route.view === 'trade' || myTradeTerminalOpen || myTradesSelectionEmpty || emptyTerminalOpen || offersTerminalOpen);
  const terminalPanelBaseTrade = emptyTerminalOpen || route.linkV2Reference ? null : route.view === 'mine' ? selectedMyTradeDetail : detailTrade;
  const terminalPanelTrade = useMemo(() => {
    if (!terminalPanelBaseTrade) {
      return null;
    }
    const walletCopy = myTrades.find((trade) => getSnapshotKey(trade) === getSnapshotKey(terminalPanelBaseTrade));
    if (!walletCopy) {
      return terminalPanelBaseTrade;
    }
    const perspectiveKey =
      resolveTerminalHistoryMergeWalletKey(walletCopy, { walletAddress: walletKey, walletReadAccounts }, walletKey) ||
      resolveTerminalHistoryMergeWalletKey(terminalPanelBaseTrade, { walletAddress: walletKey, walletReadAccounts }, walletKey);
    return mergeTradeSnapshotEnrichment(terminalPanelBaseTrade, walletCopy, perspectiveKey);
  }, [myTrades, terminalPanelBaseTrade, walletKey, walletReadAccounts]);
  const terminalPanelTradeKey = terminalPanelTrade ? getSnapshotKey(terminalPanelTrade) : '';
  const balanceReference = useMemo(() => {
    if (route.linkV2Reference) return { protocol: 'link-v2' as const, chainId: route.linkV2Reference.chainId,
      contractAddress: route.linkV2Reference.escrow, orderId: route.linkV2Reference.id };
    const identity = terminalPanelTrade?.v2;
    if (!identity || !['private-v2', 'direct-v2', 'counter-v2'].includes(identity.protocol)) return null;
    return { protocol: identity.protocol as TradeBalanceDisclosureProtocol, chainId: identity.chainId,
      contractAddress: identity.contractAddress, orderId: String(terminalPanelTrade!.tradeId) };
  }, [route.linkV2Reference, terminalPanelTrade]);
  const [terminalBalance, setTerminalBalance] = useState<TerminalBalanceSelection | null>(null);
  const balanceReferenceKey = balanceReference ? `${balanceReference.protocol}:${balanceReference.chainId}:${balanceReference.contractAddress}:${balanceReference.orderId}` : '';
  const balanceRoot = sharedWalletSession?.otcV2ActionRuntime;
  useEffect(() => {
    let current = true;
    if (!walletHasAes || !balanceRoot || !balanceReference) return;
    void (async () => {
      const selected = await balanceRoot.forReference?.(balanceReference) ?? balanceRoot;
      const runtime = selected.tradeBalances[balanceReference.protocol];
      if (current && runtime && selected.isCurrent()) setTerminalBalance(previous => selectTerminalBalance(previous,
        { root: balanceRoot, owner: walletKey, key: balanceReferenceKey, runtime }));
    })().catch(() => { if (current) setTerminalBalance(null); });
    return () => { current = false; };
  }, [balanceRoot, balanceReference, balanceReferenceKey, walletHasAes, walletKey]);
  const selectedBalanceRuntime = terminalBalance && terminalBalance.root === balanceRoot && terminalBalance.owner === walletKey && terminalBalance.key === balanceReferenceKey
    ? terminalBalance.runtime : null;
  useEffect(() => {
    setTerminalPanelTab('overview');
  }, [terminalPanelTradeKey]);
  const terminalHistoryTargetTrade =
    route.view === 'mine'
      ? terminalPanelTrade
      : route.view === 'trade' && !routeHasUnsupportedContract
        ? terminalPanelTrade
        : null;
  const terminalHistoryWalletAddress = terminalHistoryTargetTrade
    ? resolveTerminalHistoryWallet(terminalHistoryTargetTrade, { walletAddress: walletKey, walletReadAccounts }).walletAddress
    : walletKey;
  useTradeTerminalHistoryHydration({
    canonicalV2LifecycleEvents: otcTradeHistoryV2LifecycleEvents,
    canonicalV2Rows: otcTradeHistoryV2Rows,
    historyLifecycleTxHashes,
    historyTransactionTimestamps,
    historyTransactionTxHashes,
    resolveBlockTimestampMap,
    setHistoryLifecycleTxHashes,
    setHistoryTransactionTimestamps,
    setHistoryTransactionTxHashes,
    targetTrade: terminalHistoryTargetTrade,
    walletAddress: terminalHistoryWalletAddress
  });
  const terminalRouteDetailPending =
    route.view === 'trade' &&
    !route.linkV2Reference &&
    !emptyTerminalOpen &&
    !detailTrade &&
    !routeHasUnsupportedContract &&
    !route.routeError &&
    !detailTradeError;
  const offersTerminalEmpty = offersTerminalOpen && route.view !== 'trade' && !terminalPanelTrade;
  // CW-238: the same base symbol as the Offers list (OtcOffersPanel).
  const offersBaseSelection = swapActionMode === 'buy' ? swapBuyTokenSelection : swapSellTokenSelection;
  const offersQuoteSelection = swapActionMode === 'buy' ? swapSellTokenSelection : swapBuyTokenSelection;
  const offersDisplayedBaseSelection = swapPriceDisplayInverted ? offersQuoteSelection : offersBaseSelection;
  const offersDisplayedBaseSymbol = swapTokenOptions.find((option) => option.value === offersDisplayedBaseSelection)?.symbol;
  const terminalShowsOpenPanel = emptyTerminalOpen || offersTerminalEmpty;
  const terminalHasTradeContent = !terminalShowsOpenPanel && Boolean(terminalPanelTrade);
  const {
    getCarbonReferenceContext,
    getCarbonReferenceDisplay
  } = useCarbonPairReferences({
    routeSurfaceView,
    routeView: route.view,
    swapBuyToken,
    swapSellToken,
    terminalPanelTrade,
    tradeComposerOfferToken: tradeComposerModel.selectedTradeOfferToken,
    tradeComposerRequestToken: tradeComposerModel.selectedTradeRequestToken,
    walletAddress
  });
  // Owner decision 2026-11-29 (CW-191): the market reference of a P2P pair is the DEX Pool price when the pair is a
  // DEX market on the chain of this App. One reader serves the header pair: the composer pair on the composer route,
  // otherwise the offers pair. No DEX market, or no recent Pool price: the Carbon reference stays. Display only: this
  // value does not reach a send, a validation, the offer ranking or the trading agent context.
  const dexMarketSource = useMemo<P2PDexMarketSource | null>(() => {
    if (!dexMarketCandidate) return null;
    try {
      return { chainId: dexMarketCandidate.chainId, pairs: readCurrentDexDisplay(dexMarketCandidate).pairs };
    } catch {
      // A candidate without reviewed display data gives no DEX reference.
      return null;
    }
  }, [dexMarketCandidate]);
  const dexReferenceUsesComposerPair = route.view === 'create' || route.view === 'counter';
  const dexReferenceBaseAddress = (dexReferenceUsesComposerPair
    ? tradeComposerModel.selectedTradeOfferToken : swapDisplayBaseToken)?.tokenAddress;
  const dexReferenceQuoteAddress = (dexReferenceUsesComposerPair
    ? tradeComposerModel.selectedTradeRequestToken : swapDisplayQuoteToken)?.tokenAddress;
  const p2pDexMarket = useMemo(
    () => resolveP2PDexMarket({
      source: dexMarketSource,
      chainId: COTI_NETWORK.chainIdDecimal,
      baseAddress: dexReferenceBaseAddress,
      quoteAddress: dexReferenceQuoteAddress
    }),
    [dexMarketSource, dexReferenceBaseAddress, dexReferenceQuoteAddress]
  );
  const p2pDexMarketKey = p2pDexMarket?.key ?? '';
  const [dexPoolPriceState, setDexPoolPriceState] = useState<{ key: string; price: number } | null>(null);
  const reportDexPoolPrice = useCallback((price: number | null) => {
    setDexPoolPriceState(previous => price === null
      ? previous?.key === p2pDexMarketKey ? null : previous
      : previous?.key === p2pDexMarketKey && previous.price === price ? previous : { key: p2pDexMarketKey, price });
  }, [p2pDexMarketKey]);
  const dexPoolPrice = p2pDexMarketKey && dexPoolPriceState?.key === p2pDexMarketKey ? dexPoolPriceState.price : null;
  const getMarketReferenceDisplay = useCallback(
    (
      baseAsset?: CarbonPriceAsset | null,
      quoteAsset?: CarbonPriceAsset | null,
      inverted = false
    ): CarbonPairReferenceDisplay | null => {
      const market = dexPoolPrice === null ? null : resolveP2PDexMarket({
        source: dexMarketSource,
        chainId: COTI_NETWORK.chainIdDecimal,
        baseAddress: baseAsset?.tokenAddress,
        quoteAddress: quoteAsset?.tokenAddress
      });
      return (market?.key === p2pDexMarketKey ? formatP2PDexPoolReferenceDisplay(market, dexPoolPrice, { inverted }) : null)
        ?? getCarbonReferenceDisplay(baseAsset, quoteAsset, inverted);
    },
    [dexMarketSource, dexPoolPrice, getCarbonReferenceDisplay, p2pDexMarketKey]
  );
  const closeTerminalPanel = useCloseTradeTerminalPanel({
    buildCurrentTradeSurfacePath,
    isMobileNav,
    mobileTerminalReturnSurfaceRef,
    navigateToTradePath,
    resetSwapLinkedOrder,
    restoreMobileDeskScroll,
    routeView: route.view,
    setEmptyTerminalDrawerOpen,
    setSelectedMyTradeDetailKey,
    setTerminalBuyInput,
    setTerminalFillInputSide,
    setTerminalHistorySheetKey,
    setTerminalPayInput,
    terminalReturnSurfaceRef
  });
  const createdTradeCopyKey = 'created-trade-link';
  const focusTradeLinkInput = () => {
    if (tradingHeaderDisabled || isWalletTransactionFlowActive(getTradeWalletFlowInput())) return;
    if (!tradeLinkInputRef.current) {
      setEmptyTerminalDrawerOpen(true);
      if (route.view === 'trade') navigateToTradePath(buildCurrentTradeSurfacePath('public'));
    }
    window.requestAnimationFrame(() => {
      tradeLinkInputRef.current?.scrollIntoView({ block: 'nearest' });
      tradeLinkInputRef.current?.focus();
    });
  };
  const {
    formatSwapAvailability,
    openSwapQuoteInTerminal,
    swapCarbonReference,
    swapCarbonReferenceContext,
    swapChainWhisperMarketLabel,
    swapDisplayQuote,
  } = useOtcSwapReviewState({
    activeTerminalSwapIntentRef,
    combinedBalanceByAssetKey,
    getCarbonReferenceContext,
    getCarbonReferenceDisplay: getMarketReferenceDisplay,
    lastAppliedSwapPinnedTradeKeyRef,
    openTradeSnapshot,
    partialFillTrade,
    processingTradeActionId,
    setSwapPinnedTradeKey,
    swapActionMode,
    swapBestQuote,
    swapBuyToken,
    swapBuyTokenKey,
    swapBuyTokenSelection,
    swapDisplayBaseToken,
    swapDisplayQuoteToken,
    swapInputAmountWei,
    swapInputMode,
    swapPinnedTrade,
    swapPriceDisplayInverted,
    swapSellToken,
    swapSellTokenKey,
    swapSellTokenSelection
  });
  const {
    appendTradeAgentMessage,
    appendTradeAgentStatusMessage,
    resolveTradeAgentQuickActionPrompt,
    selectTradeAgentQuickAction,
    setTradeAgentAction,
    setTradeAgentError,
    setTradeAgentExplicitContext,
    setTradeAgentFeeQuote,
    setTradeAgentLoading,
    setTradeAgentPanelMode,
    setTradeAgentPrompt,
    setTradeAgentRetryPaymentRequestId,
    setTradeAgentRetryPaymentTxHash,
    setTradeAgentStatus,
    tradeAgentAction,
    tradeAgentError,
    tradeAgentExplicitContext,
    tradeAgentFeeLabel,
    tradeAgentLoading,
    tradeAgentMessages,
    tradeAgentMessagesEndRef,
    tradeAgentPanelMode,
    tradeAgentPrompt,
    tradeAgentRetryPaymentTxHash,
    tradeAgentStatus,
    updateTradeAgentPrompt,
    visibleTradeAgentQuickActions
  } = useP2PTradeAgentSession({
    hasDetailTrade: Boolean(detailTrade),
    hasReviewOrders: myTrades.length > 0,
    routeSurfaceView,
    swapActionMode,
    swapBuyTokenSymbol: swapBuyToken?.symbol,
    swapSellTokenSymbol: swapSellToken?.symbol
  });
  const currentAppHelpPath = typeof window === 'undefined' ? '/otc/agent' : window.location.pathname;
  const {
    appHelpCanRetry,
    appHelpError,
    appHelpLoading,
    appHelpMessages,
    appHelpMessagesEndRef,
    appHelpPrompt,
    appHelpQuickQuestions,
    askAppHelpQuestion,
    retryAppHelpQuestion,
    showAppHelpTopic,
    submitAppHelp,
    updateAppHelpPrompt
  } = useP2PAppHelp({
    active: routeSurfaceView === 'agent' && tradeAgentPanelMode === 'help',
    currentPath: currentAppHelpPath
  });
  useEffect(() => {
    if (!appHelpLaunchContext || routeSurfaceView !== 'agent') {
      return;
    }
    setTradeAgentPanelMode('help');
    const launchTopicId =
      appHelpLaunchContext.topicId ??
      (appHelpLaunchContext.reason ? getAppHelpReadinessTopicId(appHelpLaunchContext.reason) : '');
    if (launchTopicId) {
      showAppHelpTopic(launchTopicId);
    }
    onAppHelpLaunchConsumed?.();
  }, [
    appHelpLaunchContext,
    onAppHelpLaunchConsumed,
    routeSurfaceView,
    setTradeAgentPanelMode,
    showAppHelpTopic
  ]);
  const {
    applyTradeAgentAction,
    askAgentAboutOrder,
    submitTradeAgentRequest
  } = useP2PTradeAgentActions({
    appendTradeAgentMessage,
    appendTradeAgentStatusMessage,
    beginCounterTrade,
    buildCurrentTradeSurfacePath,
    detailTrade,
    formatSwapAvailability,
    getCarbonReferenceContext,
    getTradeSigner,
    myTrades,
    navigateDeskView,
    navigateToTradePath,
    openTradeSnapshot,
    privateRewardTokenDecimals,
    privateRewardTokenSymbol,
    publicOpenTrades,
    refreshAllTradingBalances,
    rewardTokenDecimals,
    rewardTokenSymbol,
    routeSurfaceView,
    routeView: route.view,
    saveMobileDeskScroll,
    setEmptyTerminalDrawerOpen,
    setSelectedMyTradeDetailKey,
    setSwapActionMode,
    setSwapBuyAmountInput,
    setSwapBuyTokenSelection,
    setSwapInputMode,
    setSwapSellAmountInput,
    setSwapSellTokenSelection,
    setTradeAgentAction,
    setTradeAgentError,
    setTradeAgentExplicitContext,
    setTradeAgentFeeQuote,
    setTradeAgentLoading,
    setTradeAgentPanelMode,
    setTradeAgentPrompt,
    setTradeAgentRetryPaymentRequestId,
    setTradeAgentRetryPaymentTxHash,
    setTradeAgentStatus,
    setTradeOfferAmountInput,
    setTradeOfferTokenSelection,
    setTradeHidePrivateLiquidity,
    setTradeRequestAmountInput,
    setTradeRequestTokenSelection,
    setTradeVisibility,
    setDirectTradeRecipient,
    startFreshOneOffTrade,
    swapActionMode,
    swapBuyToken,
    swapCarbonReferenceContext,
    swapChainWhisperMarketLabel,
    swapDisplayQuote,
    swapSellToken,
    terminalReturnSurfaceRef,
    tradeAgentAction,
    tradeAgentExplicitContext,
    tradeAgentMessages,
    tradeAgentPrompt,
    tradeComposerModel,
    walletAddress
  });
  const isComposerRoute = route.view === 'create' || route.view === 'counter';
  const isCounterRouteWithoutParent = route.view === 'counter' && !counterParentTrade;
  const showSwapSurface = routeSurfaceView === 'swap' && !isComposerRoute;
  const showAgentSurface = routeSurfaceView === 'agent' && !isComposerRoute;
  const showPublicSurface = routeSurfaceView === 'public' && !isComposerRoute;
  const showOffersSurface =
    !route.privateLiquidityView && activeSwapVenue === 'otc' && (showSwapSurface || showPublicSurface || desktopCreateOffersOpen);
  const offerQuoteCandidates = useMemo(
    () => approvedOffersDesignQa
      ? offersQaHidesCandidates ? [] : approvedOffersQaCandidates
      : swapActionMode === 'buy'
        ? swapMarketBuyQuote.candidates
        : swapMarketSellQuote.candidates,
    [
      approvedOffersDesignQa,
      approvedOffersQaCandidates,
      offersQaHidesCandidates,
      swapActionMode,
      swapMarketBuyQuote.candidates,
      swapMarketSellQuote.candidates
    ]
  );
  const offerFiltersActive = tradeTypeFilter !== 'all';
  const filteredOfferQuoteCandidates = useMemo(() => {
    if (!offerFiltersActive) return offerQuoteCandidates;
    const matchingTradeKeys = new Set(
      filterAndSortTradeDesk(
        offerQuoteCandidates.map((candidate) => candidate.trade),
        {
          access: 'all',
          pair: 'all',
          search: '',
          sort: 'newest',
          type: tradeTypeFilter
        }
      ).map(getSnapshotKey)
    );
    return offerQuoteCandidates.filter(
      (candidate) => candidate.tradeKey === swapPinnedTradeKey || matchingTradeKeys.has(getSnapshotKey(candidate.trade))
    );
  }, [
    offerFiltersActive,
    offerQuoteCandidates,
    swapPinnedTradeKey,
    tradeTypeFilter
  ]);
  const filteredOfferBestQuote = filteredOfferQuoteCandidates.reduce<OtcSwapQuoteCandidate | null>(
    (best, candidate) => best === null || candidate.price < best.price ? candidate : best,
    null
  );
  const showStrategyRecovery = route.view === 'mine' && (route.privateLiquidityView === 'mine' || route.privateLiquidityView === 'intents');
  const marketOverviewClassView = routeSurfaceView ?? route.view;
  const tradeTerminalRendererProps: Omit<TradeTerminalRendererProps, 'snapshot'> = {
    routeView: route.view,
    walletAddress,
    walletKey,
    onCotiNetwork,
    lastCopiedKey,
    reversedRateTradeIds,
    expandedMakerControls,
    terminalFillInputSide,
    terminalPayInput,
    terminalBuyInput,
    processingTradeActionId,
    terminalHistorySheetKey,
    setTerminalFillInputSide,
    setTerminalPayInput,
    setTerminalBuyInput,
    setTerminalHistorySheetKey,
    acceptTrade,
    askAgentAboutOrder,
    beginCounterTrade,
    beginEditTrade,
    buildTradeShareUrl,
    cancelTrade,
    changePrivateBookBudgetVisibility,
    renderDirectRefund: snapshot => {
      const identity = snapshot.v2;
      if (!identity || identity.protocol !== 'direct-v2' || !ensureTradeFunding) return null;
      const escrow = identity.contractAddress.toLowerCase();
      const tradeId = String(snapshot.tradeId);
      return <DirectTradeRefundControls key={`direct-refund:${walletKey}:${identity.chainId}:${escrow}:${tradeId}`}
        runtime={sharedWalletSession?.otcV2ActionRuntime} owner={walletKey} chainId={identity.chainId} escrow={escrow} tradeId={tradeId}
        locked={snapshot.directTermsMetadata?.offerLocked === true}
        disabled={!onCotiNetwork || creatingTrade || Boolean(processingTradeActionId) || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)}
        confirmFunding={ensureTradeFunding} refresh={() => {
          refreshOneOffV2Trades();
          refreshTradeDataInBackground(snapshot.tradeId, escrow);
        }} />;
    },
    renderTradeBalanceDisclosure: snapshot => {
      const identity = snapshot.v2, reference = balanceReference, runtime = selectedBalanceRuntime;
      if (!walletHasAes || !runtime || !identity || !reference || identity.chainId !== reference.chainId ||
          identity.contractAddress.toLowerCase() !== reference.contractAddress.toLowerCase() || String(snapshot.tradeId) !== reference.orderId) return null;
      return <TradeBalanceDisclosureV2 key={`terminal-balance:${walletKey}:${balanceReferenceKey}`} runtime={runtime} orderId={String(snapshot.tradeId)}
          tokenInfoByKey={customTradeTokenInfoByAddress} ensureTokenInfo={ensureOtcV2TokenInfo} confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
          actionInProgress={creatingTrade || Boolean(processingTradeActionId) || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)}
          onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })} />;
    },
    copyWithFeedback,
    declineTrade,
    getCarbonReferenceDisplay: getMarketReferenceDisplay,
    partialFillTrade,
    renderActionNotice: renderP2PActionNotice,
    renderTradeConversationButton,
    resolveKnownTradeAccessSecret,
    resolveTerminalAssetBalanceLabel,
    toggleMakerControls,
    toggleTradeRateDirection,
    terminalHistoryConfigParams,
    showHistoryControl: false
  };

  const tradePricePairLabel =
    tradeComposerModel.selectedTradeOfferToken && tradeComposerModel.selectedTradeRequestToken
      ? `${tradeComposerModel.selectedTradeRequestToken.symbol}/${tradeComposerModel.selectedTradeOfferToken.symbol}`
      : 'Quote/Base';
  const tradeReversePricePairLabel =
    tradeComposerModel.selectedTradeOfferToken && tradeComposerModel.selectedTradeRequestToken
      ? `${tradeComposerModel.selectedTradeOfferToken.symbol}/${tradeComposerModel.selectedTradeRequestToken.symbol}`
      : 'Base/Quote';
  const tradeComposerCarbonPriceReference = getMarketReferenceDisplay(
    tradeComposerModel.selectedTradeOfferToken,
    tradeComposerModel.selectedTradeRequestToken
  );
  const tradeComposerReverseCarbonPriceReference = getMarketReferenceDisplay(
    tradeComposerModel.selectedTradeOfferToken,
    tradeComposerModel.selectedTradeRequestToken,
    true
  );
  const canonicalCreateBaseSelection = createBaseIsOffer ? tradeOfferTokenSelection : tradeRequestTokenSelection;
  const canonicalCreateQuoteSelection = createBaseIsOffer ? tradeRequestTokenSelection : tradeOfferTokenSelection;
  const canonicalCreateBaseToken = createBaseIsOffer ? tradeComposerModel.selectedTradeOfferToken : tradeComposerModel.selectedTradeRequestToken;
  const canonicalCreateQuoteToken = createBaseIsOffer ? tradeComposerModel.selectedTradeRequestToken : tradeComposerModel.selectedTradeOfferToken;
  const canonicalCreateSide = createBaseIsOffer ? 'sell' : 'buy';
  const displayedCreateSide = resolveDisplayedTradeActionSide(canonicalCreateSide, swapPriceDisplayInverted);
  const canonicalCreateBaseSymbol = canonicalCreateBaseToken?.symbol ?? 'Base';
  const canonicalCreateQuoteSymbol = canonicalCreateQuoteToken?.symbol ?? 'Quote';
  const displayedCreateBaseSymbol = swapPriceDisplayInverted ? canonicalCreateQuoteSymbol : canonicalCreateBaseSymbol;

  const changeComposerTokenSelection = (isOffer: boolean, key: TradeTokenPresetKey) => {
    if (tradingHeaderDisabled || isWalletTransactionFlowActive(getTradeWalletFlowInput())) return;
    setCreatePairEdited(true);
    setTradeHidePrivateLiquidity(resolveTradeBudgetPrivacyForPairChange(
      tradeHidePrivateLiquidity,
      [tradeOfferTokenSelection, tradeRequestTokenSelection],
      [isOffer ? key : tradeOfferTokenSelection, isOffer ? tradeRequestTokenSelection : key]
    ));
    (isOffer ? setTradeOfferTokenSelection : setTradeRequestTokenSelection)(key);
  };

  const composerActionNotice = renderP2PActionNotice('composer');

  const tradeAccessSettings = (
    <TradeAccessSettings
      disabled={Boolean(editingTrade || counterParentTrade)}
      directTradeRecipient={directTradeRecipient}
      directTradeRecipientIsValid={directTradeRecipientIsValid}
      directTradeRecipientNormalized={directTradeRecipientNormalized}
      onDirectTradeRecipientChange={setDirectTradeRecipient}
      onTradeVisibilityChange={visibility => { clearCreatedTrade(); setTradeVisibility(visibility); }}
      tradeVisibility={tradeVisibility}
    />
  );

  // CW-187: a saved Book request holds every new Book send (no-resend rule). Its recovery row shows in the action
  // panel, under the main action, on load and after each action. The row reads the saved record from local storage;
  // release still needs the verified confirmation of its Check status action.
  const bookRecoveryRow = sharedWalletSession?.otcV2ActionRuntime?.privateBook ? <div className="p2p-book-hold-row">
        <PrivateBookV2RecoveryPanel
          key={`book-recovery:${walletKey}:${chainId}`}
          runtime={sharedWalletSession.otcV2ActionRuntime} ownerAddress={walletAddress} privacyUnlocked={walletHasAes}
          actionInProgress={creatingTrade || Boolean(processingTradeActionId) || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)}
          tokenInfoByKey={customTradeTokenInfoByAddress} ensureTokenInfo={ensureOtcV2TokenInfo}
          confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
          onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })}
          onConfirmed={() => { refreshOneOffV2Trades(); }}
        />
  </div> : null;
  const tradeComposer = (
    <TradeComposerPanel
      holdRow={bookRecoveryRow}
      onUserEdit={clearCreatedTrade}
      tradeVisibility={tradeVisibility}
      validationDisplayMode="after-interaction"
      title={
        editingTrade
          ? `Edit public offer #${editingTrade.tradeId}`
          : counterParentTrade
            ? `Counter offer #${counterParentTrade.tradeId}`
            : 'Create offer'
      }
      metaLabel={
        editingTrade
          ? 'Cancel and replace public offer'
          : counterParentTrade
          ? `Linked counter to ${shortenAddress(counterParentTrade.maker)}`
          : tradeVisibility === 'public'
            ? 'Public offer'
            : tradeVisibility === 'direct'
              ? directTradeRecipientIsValid
                ? `Direct to ${shortenAddress(directTradeRecipientNormalized)}`
                : 'Direct proposal'
              : 'Private link'
      }
      escrowContractAddress={tradeComposerSendContract.address}
      escrowContractLabel={tradeComposerSendContract.label}
      safetyNote={
        editingTrade
          ? 'Editing creates a new public offer and cancels the original in the same transaction.'
          : counterParentTrade
          ? 'The counter offer is created as a linked private offer for the original maker.'
          : 'Escrow settlement and trade terms are stored on-chain.'
      }
      sendLabel={
        editingTrade
          ? 'Save Edit'
          : counterParentTrade
            ? 'Send Counter'
            : 'Create offer'
      }
      sendingLabel="Creating..."
      sendTitle={
        editingTrade
          ? 'Cancel the old public offer and create the replacement.'
          : counterParentTrade
            ? 'Create a linked counter trade on chain.'
            : 'Create the escrow offer on chain.'
      }
      actionNotice={composerActionNotice}
      showHeader={Boolean(editingTrade || counterParentTrade)}
      feeMode={tradeFeeModeSelection}
      onFeeModeChange={setTradeFeeModeSelection}
      feeSummaryLabel={tradeComposerModel.tradeFeeSummaryLabel}
      feeError={tradeComposerModel.tradeComposerFieldErrors.fee}
      offerTokenOptions={tradeComposerModel.tradeTokenOptions}
      requestTokenOptions={tradeComposerModel.tradeTokenOptions}
      offerTokenSelection={tradeOfferTokenSelection}
      onOfferTokenSelectionChange={(value) => changeComposerTokenSelection(true, value as TradeTokenPresetKey)}
      requestTokenSelection={tradeRequestTokenSelection}
      onRequestTokenSelectionChange={(value) => changeComposerTokenSelection(false, value as TradeTokenPresetKey)}
      offerAssetError={tradeComposerModel.tradeComposerFieldErrors.offerAsset}
      requestAssetError={tradeComposerModel.tradeComposerFieldErrors.requestAsset}
      offerCustomAddress={tradeOfferCustomTokenAddress}
      onOfferCustomAddressChange={setTradeOfferCustomTokenAddress}
      requestCustomAddress={tradeRequestCustomTokenAddress}
      onRequestCustomAddressChange={setTradeRequestCustomTokenAddress}
      offerCustomMetaLabel={tradeComposerModel.tradeOfferCustomMetaLabel}
      requestCustomMetaLabel={tradeComposerModel.tradeRequestCustomMetaLabel}
      offerVerifyUrl={tradeComposerModel.tradeOfferVerifyUrl}
      requestVerifyUrl={tradeComposerModel.tradeRequestVerifyUrl}
      offerAmountInput={tradeOfferAmountInput}
      onOfferAmountInputChange={updateTradeOfferAmountInput}
      requestAmountInput={tradeRequestAmountInput}
      onRequestAmountInputChange={updateTradeRequestAmountInput}
      offerAmountLabel={tradeComposerModel.tradeOfferAmountLabel}
      requestAmountLabel={tradeComposerModel.tradeRequestAmountLabel}
      offerAmountPlaceholder="0"
      requestAmountPlaceholder="0"
      offerAmountError={tradeComposerModel.tradeComposerFieldErrors.offerAmount}
      requestAmountError={tradeComposerModel.tradeComposerFieldErrors.requestAmount}
      priceInput={tradePriceInput}
      onPriceInputChange={updateTradePriceInput}
      onPriceReverseInputChange={updateTradeReversePriceInput}
      priceLabel="Price"
      pricePlaceholder="0"
      priceReference={tradeComposerCarbonPriceReference}
      priceReverseInput={tradeReversePriceInput}
      priceError={tradeReversePriceError}
      priceReverseReference={tradeComposerReverseCarbonPriceReference}
      priceReverseSummaryLabel={tradeReversePricePairLabel}
      priceSummaryLabel={tradePricePairLabel}
      priceDisplayInverted={swapPriceDisplayInverted !== !createBaseIsOffer}
      onPriceDisplayInvertedChange={(inverted) => setSwapPriceDisplayInverted(inverted !== !createBaseIsOffer)}
      priceHelpText=""
      pricePlacement="top"
      showPriceRatioPreview
      canUseMaxOfferAmount={tradeComposerModel.canUseTradeOfferMax}
      onUseMaxOfferAmount={() => updateTradeOfferAmountInput(tradeComposerModel.tradeOfferMaxInputValue)}
      offerAmountSummaryLabel={tradeComposerModel.tradeOfferAmountSummaryLabel}
      requestAmountSummaryLabel={tradeComposerModel.tradeRequestAmountSummaryLabel}
      offerBalanceSummaryLabel={walletAddress && onCotiNetwork && !walletHasAes && tradeComposerModel.selectedTradeOfferToken?.kind === 'private-erc20' ? 'Locked' : tradeComposerModel.tradeOfferBalanceSummaryLabel}
      requestBalanceSummaryLabel={walletAddress && onCotiNetwork && !walletHasAes && tradeComposerModel.selectedTradeRequestToken?.kind === 'private-erc20' ? 'Locked' : tradeComposerModel.tradeRequestBalanceSummaryLabel}
      offerBalanceBreakdownLabel={tradeComposerModel.tradeOfferBalanceBreakdownLabel}
      requestBalanceBreakdownLabel={tradeComposerModel.tradeRequestBalanceBreakdownLabel}
      pricingSourceFields={tradePricingEditedFields}
      displayedTradeSide={canonicalCreateBaseToken && canonicalCreateQuoteToken ? displayedCreateSide : undefined}
      displayedTradeBaseSymbol={displayedCreateBaseSymbol}
      onSwapSides={() => {
        const nextOfferToken = tradeRequestTokenSelection;
        const nextRequestToken = tradeOfferTokenSelection;
        const nextOfferCustomAddress = tradeRequestCustomTokenAddress;
        const nextRequestCustomAddress = tradeOfferCustomTokenAddress;
        const nextOfferAmount = tradeRequestAmountInput;
        const nextRequestAmount = tradeOfferAmountInput;
        setTradePriceInput('');
        setTradePricingEditedFields([]);
        setTradeOfferTokenSelection(nextOfferToken);
        setTradeRequestTokenSelection(nextRequestToken);
        setTradeOfferCustomTokenAddress(nextOfferCustomAddress);
        setTradeRequestCustomTokenAddress(nextRequestCustomAddress);
        setTradeOfferAmountInput(nextOfferAmount);
        setTradeRequestAmountInput(nextRequestAmount);
        setCreateBaseIsOffer(!createBaseIsOffer);
        setCreatePairEdited(true);
      }}
      swapDisabled={tradingHeaderDisabled}
      tradePreviewLabel={tradeComposerModel.tradePreviewLabel}
      tradeRateLabel={tradeComposerModel.tradeRateLabel}
      tradeReverseRateLabel={tradeComposerModel.tradeReverseRateLabel}
      expiresHoursInput={tradeExpiryHoursInput}
      onExpiresHoursInputChange={(value) => setTradeExpiryHoursInput(value.replace(/[^0-9]/g, ''))}
      expiresNever={tradeHasNoExpiry}
      onExpiresNeverChange={setTradeHasNoExpiry}
      expiryError={tradeComposerModel.tradeComposerFieldErrors.expiry}
      hidePrivateLiquidity={tradeHidePrivateLiquidity}
      privateTokenAmounts={tradeComposerModel.selectedTradeOfferToken?.kind === 'private-erc20' || tradeComposerModel.selectedTradeRequestToken?.kind === 'private-erc20'}
      canHidePrivateLiquidity={tradeComposerModel.canHidePrivateLiquidity}
      hiddenLiquidityUnavailableMessage={tradeComposerModel.hiddenLiquidityUnavailableMessage}
      onHidePrivateLiquidityChange={setTradeHidePrivateLiquidity}
      sending={creatingTrade}
      canSend={tradeComposerModel.canSendTradeOffer && !tradeReversePriceError}
      settingsSlot={tradeAccessSettings}
      onSendTradeOffer={() => {
        createTrade().catch(() => {});
      }}
      generalError={tradeComposerModel.tradeComposerFieldErrors.general}
      validationMessage={tradeComposerModel.tradeComposerValidationMessage || undefined}
    />
  );
  // The refusal text of that hold shows in the action notice, not as a second line in each panel.
  const shownTradeActionError = isP2PBookHoldMessage(tradeActionError) ? '' : tradeActionError;
  const contextualAppHelpReason = useMemo<AppHelpReason | null>(() => {
    const readinessError = [walletError, tradeActionError]
      .map((message) => message.trim())
      .find((message) => /\b(wallet|network|privacy|unlock|account|balance|fund|gas)\b/iu.test(message));
    if (!readinessError) {
      return null;
    }
    if (!walletKey || /\bconnect(?:ed)?\b.*\bwallet\b|\bwallet\b.*\bconnect/iu.test(readinessError)) {
      return 'wallet-needed';
    }
    if (/\bnetwork\b|\bcoti mainnet\b/iu.test(readinessError)) {
      return 'wrong-network';
    }
    if (/\bprivacy\b|\bunlock\b|\baes\b|\bsnap\b/iu.test(readinessError)) {
      return 'privacy-locked';
    }
    if (/\baccount\b/iu.test(readinessError)) {
      return 'account-needed';
    }
    if (/\bbalance\b|\bfund\b|\bgas\b/iu.test(readinessError)) {
      return 'funds-needed';
    }
    return 'generic-error';
  }, [tradeActionError, walletError, walletKey]);

  return (
    <>
      {dexMarketCandidate && p2pDexMarket ? <P2PDexPoolReferenceProbe
        key={p2pDexMarket.key}
        candidate={dexMarketCandidate}
        pair={p2pDexMarket.pair}
        onPoolPrice={reportDexPoolPrice}
      /> : null}
      {renderTradingHeader?.({
        baseSelection: isComposerRoute ? canonicalCreateBaseSelection : swapBuyTokenSelection,
        quoteSelection: isComposerRoute ? canonicalCreateQuoteSelection : swapSellTokenSelection,
        baseToken: isComposerRoute ? canonicalCreateBaseToken : swapBuyToken,
        quoteToken: isComposerRoute ? canonicalCreateQuoteToken : swapSellToken,
        tokenOptions: isComposerRoute ? tradeComposerModel.tradeTokenOptions : swapTokenOptions,
        onTokenSelectionChange: (side, key) => {
          if (tradingHeaderDisabled || isWalletTransactionFlowActive(getTradeWalletFlowInput()) ||
              !(isComposerRoute ? tradeComposerModel.tradeTokenOptions : swapTokenOptions).some(option => option.value === key)) return;
          if (isComposerRoute) {
            if (canonicalCreateBaseSelection.startsWith('custom') || canonicalCreateQuoteSelection.startsWith('custom')) return;
            const isOffer = side === 'buy' ? createBaseIsOffer : !createBaseIsOffer;
            changeComposerTokenSelection(isOffer, key);
            return;
          }
          ensureDistinctSwapTokenSelection(side, key);
        },
        disabled: tradingHeaderDisabled || (isComposerRoute && (canonicalCreateBaseSelection.startsWith('custom') || canonicalCreateQuoteSelection.startsWith('custom'))),
        reference: isComposerRoute ? getMarketReferenceDisplay(canonicalCreateBaseToken, canonicalCreateQuoteToken, swapPriceDisplayInverted) : swapCarbonReference
      })}
    <main
      data-p2p-pending-reads={import.meta.env.DEV || import.meta.env.MODE === 'coti-testnet-candidate' ? [
        initializingOtcV2History && 'history-setup',
        initializingOtcV2Actions && 'actions-setup',
        loadingOneOffV2Trades && 'one-off'
      ].filter(Boolean).join(',') : undefined}
      className={`standalone-trades-shell p2p-trading-shell${terminalPanelOpen ? ' p2p-trading-shell-drawer-open' : ''}${
        terminalShowsOpenPanel ? ' p2p-trading-shell-empty-terminal' : ''
      }${
        offersTerminalOpen ? ' p2p-trading-shell-offers-terminal' : ''
      }${
        !isComposerRoute ? ' p2p-trading-shell-has-overview' : ''
      }${isComposerRoute ? ' p2p-trading-shell-create' : ''}${
        desktopCreateOffersOpen ? ' p2p-trading-shell-create-with-offers' : ''
      }${
        routeSurfaceView === 'mine' ? ' p2p-trading-shell-mine' : ''
      }${terminalRouteReturnSurface ? ` p2p-trading-shell-terminal-source-${terminalRouteReturnSurface}` : ''}${
        mobileKeyboardOpen ? ' p2p-keyboard-open' : ''
      }`}
    >
      <TradeMarketOverviewPanel
        isComposerRoute={isComposerRoute}
        marketOverviewClassView={marketOverviewClassView}
        tradeViewTabs={tradeViewTabs}
        createDeskIdentity={createDeskIdentity}
        tradeDeskIdentity={tradeDeskIdentity}
        openPublicTradeCount={routeSurfaceView === 'public' ? offerQuoteCandidates.length : openPublicTradeCount}
        receivedOpenTradeOfferCount={receivedOpenTradeOffers.length}
        myOpenTradeCount={myOpenTrades.length}
        walletTradeHistoryCount={walletTradeHistory.length}
        walletError={showOffersSurface && !approvedOffersDesignQa && walletError === publicTradesError ? '' : walletError}
        tradeActionError={(showOffersSurface && !approvedOffersDesignQa && (otcV2SetupError || shownTradeActionError) === publicTradesError)
          || (isDexProduct && isP2PWalletRequiredMessage(otcV2SetupError || shownTradeActionError)) ? '' : (otcV2SetupError || shownTradeActionError)}
      />
      {sharedWalletSession?.otcV2ActionRuntime ? <PendingTradeRecoveryDisclosure key={`pending-recovery:${walletKey}:${chainId}`}>
        {walletHasAes && sharedWalletSession?.otcV2ActionRuntime?.link ? <LinkTradeV2CreationRecoveryPanel
          key={`${walletKey}:${chainId}`}
          runtime={sharedWalletSession.otcV2ActionRuntime.link}
          ownerAddress={walletAddress}
          actionInProgress={creatingTrade || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)}
          tokenInfoByKey={customTradeTokenInfoByAddress}
          ensureTokenInfo={ensureOtcV2TokenInfo}
          confirmFunding={ensureTradeFunding}
          runWalletFlow={runTradeWalletPromptFlow}
          onCreated={created => {
            setCreatedTradeLink(new URL(created.sharePath, window.location.origin).href);
            navigateToTradePath(created.sharePath);
          }}
        /> : null}
        {walletHasAes && sharedWalletSession?.otcV2ActionRuntime?.counter ? <CounterTradeV2Controls
          runtime={sharedWalletSession.otcV2ActionRuntime.counter} ownerAddress={walletAddress}
          actionInProgress={creatingTrade || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)}
          tokenInfoByKey={customTradeTokenInfoByAddress} ensureTokenInfo={ensureOtcV2TokenInfo}
          confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
          onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })}
        /> : null}
        {walletHasAes && sharedWalletSession?.otcV2ActionRuntime?.link?.balance ? <TradeBalanceDisclosureV2 key={`link-balance:${walletKey}:${chainId}`}
          runtime={sharedWalletSession.otcV2ActionRuntime.link.balance} tokenInfoByKey={customTradeTokenInfoByAddress} ensureTokenInfo={ensureOtcV2TokenInfo}
          actionInProgress={creatingTrade || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)} confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
          onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })} /> : null}
        {walletHasAes && sharedWalletSession?.otcV2ActionRuntime?.counter?.balance ? <TradeBalanceDisclosureV2 key={`counter-balance:${walletKey}:${chainId}`}
          runtime={sharedWalletSession.otcV2ActionRuntime.counter.balance} tokenInfoByKey={customTradeTokenInfoByAddress} ensureTokenInfo={ensureOtcV2TokenInfo}
          actionInProgress={creatingTrade || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)} confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
          onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })} /> : null}
        {walletHasAes ? (['private-v2', 'direct-v2'] as const).map(protocol => {
          const runtime = sharedWalletSession?.otcV2ActionRuntime?.tradeBalances[protocol];
          return runtime ? <TradeBalanceDisclosureV2 key={`balance-recovery:${protocol}:${walletKey}:${chainId}`} runtime={runtime}
            tokenInfoByKey={customTradeTokenInfoByAddress} ensureTokenInfo={ensureOtcV2TokenInfo}
            actionInProgress={creatingTrade || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)}
            confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
            onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })} /> : null;
        }) : null}
      </PendingTradeRecoveryDisclosure> : null}
      {onOpenAppHelp && contextualAppHelpReason ? (
        <div className="p2p-contextual-help">
          <span>Need help with this readiness step?</span>
          <button type="button" onClick={() => onOpenAppHelp(contextualAppHelpReason)}>
            Get help
          </button>
        </div>
      ) : null}

      {showOffersSurface ? (
        <OtcOffersPanel
          actionMode={swapActionMode}
          linkedActionModes={swapLinkedActionModes}
          pinnedTradeKey={swapPinnedTradeKey}
          onClearPinnedOrder={clearSwapPinnedOrder}
          pinnedTrade={approvedOffersQaState === 'stale' ? null : swapPinnedTrade}
          sellTokenSelection={swapSellTokenSelection}
          buyTokenSelection={swapBuyTokenSelection}
          tokenOptions={swapTokenOptions}
          displayQuote={offersQaHidesCandidates
            ? null
            : approvedOffersDesignQa ? approvedOffersQaCandidates[1] : swapDisplayQuote}
          bestQuote={offersQaHidesCandidates ? null : filteredOfferBestQuote}
          quoteCandidates={offersQaHidesCandidates ? [] : filteredOfferQuoteCandidates}
          carbonReference={approvedOffersQaState === 'no-market'
            ? null
            : approvedOffersDesignQa
              ? { label: '0.247 cwTPQ', title: 'Carbon market reference', basisLabel: 'cwTPQ/cwTPB' }
              : swapCarbonReference}
          priceDisplayInverted={swapPriceDisplayInverted}
          marketLabel={swapChainWhisperMarketLabel}
          filtersOpen={mobileTradeFiltersOpen}
          filtersActive={offerFiltersActive}
          filterResultSummary={offerFiltersActive
            ? `${filteredOfferQuoteCandidates.length} of ${offerQuoteCandidates.length} offers`
            : `${offerQuoteCandidates.length} offers`}
          loadingOffers={approvedOffersQaState === 'loading' || (!approvedOffersDesignQa && loadingPublicTrades)}
          offersError={approvedOffersDesignQa
            ? approvedOffersQaState === 'error'
              ? 'The market could not refresh. Your direction and filters are unchanged.'
              : ''
            : publicTradesError}
          typeFilter={tradeTypeFilter}
          typeFilterOptions={tradeTypeFilterOptions}
          onActionModeChange={changeSwapActionMode}
          onToggleFilters={() => setMobileTradeFiltersOpen((isOpen) => !isOpen)}
          onTypeFilterChange={(value) => setTradeTypeFilter(value as TradeDeskTypeFilter)}
          onClearFilters={() => {
            setTradeTypeFilter('all');
          }}
          onConnectWallet={sharedWalletActions ? () => {
            Promise.resolve(sharedWalletActions.connectBrowserWallet(preferredBrowserWalletId || undefined, { preparePrivacy: true }))
              .catch(connectError => setTradeActionError(getProviderErrorMessage(connectError, 'Could not connect the selected wallet.')));
          } : undefined}
          onRetryOffers={() => {
            void refreshPublicTrades();
          }}
          onCreateLimitOrder={openLimitOrderFromSwapPair}
          onOpenTradeLink={focusTradeLinkInput}
          onOpenQuote={openSwapQuoteInTerminal}
          formatAvailability={approvedOffersDesignQa
            ? (quote) => !quote
              ? 'Unavailable'
              : quote.availability.kind === 'terminal'
              ? 'Private'
              : quote.tradeId === 91 ? '1,250 cwTPB' : '2,400 cwTPB'
            : formatSwapAvailability}
        />
      ) : null}
      {showStrategyRecovery ? <button type="button" className="standalone-trade-secondary-btn"
        disabled={tradingHeaderDisabled} onClick={() => navigateToTradePath('/otc/orders')}>Back to My trades</button> : null}
      {showStrategyRecovery ? (
        <PrivateLiquidityWorkspace
          recoveryOnly
          activeView={route.privateLiquidityView!}
          intentMode={route.view === 'mine' ? 'manage' : 'create'}
          deploymentReady={privateLiquidityData.deploymentReady}
          model={privateLiquidityData.model}
          positionTokens={privateLiquidityPositionTokens}
          managedPositionInventory={privateLiquidityManagedInventory}
          ownerPrivateHistory={privateLiquidityOwnerData.history}
          ownerPrivateDataStatus={privateLiquidityOwnerData.status}
          ownerPrivateDataLoading={privateLiquidityOwnerData.status === 'loading'}
          ownerPrivateDataError={privateLiquidityOwnerData.error}
          routeError={route.routeError || privateLiquidityData.error || privateLiquidityData.historyError}
          walletReady={privateLiquidityWalletReady}
          processingPositionAction={privateLiquidityPositionAction.currentAction}
          positionActionBusy={privateLiquidityPositionAction.busy}
          positionActionMessage={privateLiquidityPositionAction.message}
          positionActionStatus={
            privateLiquidityPositionAction.stage === 'success'
              ? 'success'
              : privateLiquidityPositionAction.stage === 'error'
                ? 'error'
                : privateLiquidityPositionAction.busy
                  ? 'pending'
                  : 'idle'
          }
          hiddenIntentBusy={privateLiquidityHiddenIntentAction.busy}
          hiddenIntentMessage={privateLiquidityHiddenIntentAction.message}
          hiddenIntentStatus={
            privateLiquidityHiddenIntentAction.stage === 'success'
              ? 'success'
              : privateLiquidityHiddenIntentAction.stage === 'error'
                ? 'error'
                : privateLiquidityHiddenIntentAction.busy
                  ? 'pending'
                  : 'idle'
          }
          hiddenIntentOwnerDataStatus={privateLiquidityHiddenIntentOwnerData.status}
          hiddenIntentOwnerPage={privateLiquidityHiddenIntentOwnerData.page}
          hiddenIntentOwnerDataError={privateLiquidityHiddenIntentOwnerData.error}
          loading={[
            'attesting',
            'syncing-events',
            'hydrating-positions'
          ].includes(privateLiquidityData.status)}
          hydratedPositionCount={privateLiquidityData.hydratedPositionCount}
          totalPositionCount={privateLiquidityData.totalPositionCount}
          onBackToPositions={() => navigateToTradePath(buildPrivateLiquidityWorkspacePath('mine'))}
          onOpenPosition={(positionId) => navigateToTradePath(buildPrivateLiquidityPositionPath(positionId))}
          onPositionAction={privateLiquidityPositionAction.execute}
          onCancelHiddenIntent={privateLiquidityHiddenIntentAction.cancel}
          onReclaimHiddenIntent={privateLiquidityHiddenIntentAction.reclaim}
          onRevealHiddenIntentOwnerData={privateLiquidityHiddenIntentOwnerData.reveal}
          onRevealOwnerPrivateData={privateLiquidityOwnerData.reveal}
          onRefresh={privateLiquidityData.refresh}
        />
      ) : null}
      {showAgentSurface ? (
        <TradeAgentPanel
          compactLayout={isMobileNav}
          mode={tradeAgentPanelMode}
          onModeChange={setTradeAgentPanelMode}
          venueLabel={isDexProduct ? 'DEX' : 'P2P'}
          pairLabel={isDexProduct
            ? 'No DEX market attached'
            : (swapDisplayBaseToken?.symbol ?? 'Base token') + ' / ' + (swapDisplayQuoteToken?.symbol ?? 'Quote token')}
          ratioLabel={(isDexProduct
            ? 'DEX requests have no attached market'
            : (swapDisplayQuoteToken?.symbol ?? 'Quote token') + '/' + (swapDisplayBaseToken?.symbol ?? 'Base token')) + (isDexProduct ? '' : ' · follows shared header orientation')}
          actionsAvailable={!isDexProduct}
          helpMessages={appHelpMessages}
          helpLoading={appHelpLoading}
          helpMessagesEndRef={appHelpMessagesEndRef}
          helpError={appHelpError}
          helpQuickQuestions={appHelpQuickQuestions}
          helpPrompt={appHelpPrompt}
          helpCanSubmit={Boolean(!appHelpLoading && appHelpPrompt.trim())}
          helpCanRetry={appHelpCanRetry}
          onAskHelpQuestion={askAppHelpQuestion}
          onRetryHelpQuestion={retryAppHelpQuestion}
          onHelpPromptChange={updateAppHelpPrompt}
          onHelpSubmit={submitAppHelp}
          feeLabel={tradeAgentFeeLabel}
          messages={tradeAgentMessages}
          loading={tradeAgentLoading}
          status={tradeAgentStatus}
          messagesEndRef={tradeAgentMessagesEndRef}
          quickActions={visibleTradeAgentQuickActions}
          prompt={tradeAgentPrompt}
          readiness={resolveTradeAgentReadiness({
            error: tradeAgentError,
            hasAccount: Boolean(walletAddress),
            loading: tradeAgentLoading,
            prompt: tradeAgentPrompt,
            retryPaymentTxHash: tradeAgentRetryPaymentTxHash,
            status: tradeAgentStatus
          })}
          retryPaymentTxHash={tradeAgentRetryPaymentTxHash}
          canUseAction={canUseTradeAgentAction}
          getActionButtonLabel={getTradeAgentActionButtonLabel}
          getActionDescription={getTradeAgentActionDescription}
          getActionCta={getTradeAgentActionCta}
          resolveQuickActionPrompt={resolveTradeAgentQuickActionPrompt}
          onApplyAction={applyTradeAgentAction}
          onActionError={setTradeAgentError}
          onSelectQuickAction={selectTradeAgentQuickAction}
          onConnectAccount={() => {
            if (!sharedWalletActions) {
              setTradeAgentError('Open the Wallet menu to connect MetaMask or CipherTrade.');
              return;
            }
            Promise.resolve(sharedWalletActions.connectBrowserWallet(preferredBrowserWalletId || undefined, {
              preparePrivacy: true
            })).catch((connectError) => {
              setTradeAgentError(getProviderErrorMessage(
                connectError,
                'Could not connect the selected wallet.'
              ));
            });
          }}
          onPromptChange={updateTradeAgentPrompt}
          onSubmit={submitTradeAgentRequest}
        />
      ) : null}

      {isComposerRoute && !showStrategyRecovery ? (
        <section className="standalone-trade-create-panel p2p-trade-workspace-panel">
          <div className="standalone-trades-section-head">
            <div>
              <h2>
                {editingTrade
                  ? `Edit public offer #${editingTrade.tradeId}`
                  : counterParentTrade
                    ? `Counter offer #${counterParentTrade.tradeId}`
                  : 'Create offer'}
              </h2>
              {editingTrade || counterParentTrade ? <p className="p2p-create-task-description">
                {editingTrade
                  ? 'Update this public offer without changing the shared pair or price display.'
                  : counterParentTrade
                    ? 'Reply with new fixed terms for the selected participant.'
                    : 'Create or update a fixed-term P2P offer.'}
              </p> : null}
            </div>
            {editingTrade ? (
              <button type="button" className="standalone-trade-secondary-btn" onClick={clearEditTrade}>
                Cancel Edit
              </button>
            ) : null}
            {counterParentTrade ? (
              <div className="standalone-trade-section-actions">
                <button type="button" className="standalone-trade-secondary-btn" onClick={() => openTradeSnapshot(counterParentTrade)}>
                  Back to Parent
                </button>
                <button type="button" className="standalone-trade-secondary-btn" onClick={cancelCounterCreate}>
                  Cancel Counter
                </button>
              </div>
            ) : null}
          </div>
          {isCounterRouteWithoutParent
            ? renderP2PEmptyState(
                'Choose an offer to counter',
                'Open a trade in the trading terminal or from the desk, then choose Counter to compose a direct counter-offer.',
                <>
                  <button type="button" onClick={openEmptyTerminalPanel}>
                    Order
                  </button>
                  <button type="button" onClick={() => navigateToTradePath('/otc/desk')}>
                    Open Desk
                  </button>
                </>
              )
            : null}
          {!isCounterRouteWithoutParent ? (
            <>
          {counterParentTrade ? (
            <TradeCounterParentSummary trade={counterParentTrade} walletAddress={walletAddress} />
          ) : null}
          {tradeComposer}
          <TradeCreatedLinkPanel
            createdTradeId={createdTradeId}
            createdTradeLink={createdTradeLink}
            lastCopiedKey={lastCopiedKey}
            createdTradeCopyKey={createdTradeCopyKey}
            onCopyCreatedTradeLink={() => copyWithFeedback(createdTradeLink, createdTradeCopyKey).catch(() => {})}
          />
            </>
          ) : null}
          {shownTradeActionError ? <p className="standalone-trade-error">{shownTradeActionError}</p> : null}
        </section>
      ) : null}

      {terminalPanelOpen ? (
        <section className="standalone-trades-section standalone-trade-detail-section">
          <div className="standalone-trades-section-head">
            <div>
              <h2>{currentCounterSelection ? 'Counter review' : route.linkV2Reference ? 'Shared trade' : offersTerminalEmpty
                ? 'Trade terminal'
                : myTradesSelectionEmpty
                  ? 'Trade details'
                : terminalPanelTrade || terminalRouteDetailPending
                ? route.view === 'mine' ? 'Trade terminal' : 'Trade review'
                : OPEN_TERMINAL_LABEL}</h2>
            </div>
            {!offersTerminalEmpty && !myTradesSelectionEmpty ? (
              <button type="button" className="standalone-trade-secondary-btn" onClick={() => { setCounterSelection(null); closeTerminalPanel(); }}>
                <ArrowLeft size={16} strokeWidth={2.3} aria-hidden="true" />
                <span>{route.view === 'mine' ? 'Back to my trades' : 'Back to offers'}</span>
              </button>
            ) : null}
          </div>
          {terminalShowsOpenPanel ? (
            <TradeTerminalOpenPanel
              inputRef={tradeLinkInputRef}
              tradeLinkInput={tradeLinkInput}
              onTradeLinkInputChange={setTradeLinkInput}
              onSubmit={openTradeFromInput}
              onOpenDesk={() => navigateToTradePath(buildCurrentTradeSurfacePath('public'))}
              onCreateOffer={() => {
                setEmptyTerminalDrawerOpen(false);
                navigateTradeView('/otc/limit');
              }}
              persistentOffers={offersTerminalEmpty}
              showOfferSelectionHint={filteredOfferQuoteCandidates.length > 0}
              tradeDirection={offersTerminalEmpty
                ? resolveDisplayedTradeActionSide(swapActionMode, swapPriceDisplayInverted)
                : undefined}
              tradeBaseSymbol={offersTerminalEmpty ? offersDisplayedBaseSymbol : undefined}
              tradeDirectionEnabled={offersTerminalEmpty ? {
                buy: swapLinkedActionModes[resolveCanonicalTradeActionSide('buy', swapPriceDisplayInverted)],
                sell: swapLinkedActionModes[resolveCanonicalTradeActionSide('sell', swapPriceDisplayInverted)]
              } : undefined}
              onTradeDirectionChange={offersTerminalEmpty
                ? (direction) => changeSwapActionMode(
                    resolveCanonicalTradeActionSide(direction, swapPriceDisplayInverted)
                  )
                : undefined}
            />
          ) : null}
          {currentCounterSelection ? <section id="counter-trade-review" aria-labelledby="counter-trade-review-heading">
            <h3 id="counter-trade-review-heading" ref={counterHeadingRef} tabIndex={-1}>Counter {currentCounterSelection.reference.id}</h3>
            <p>Chain {currentCounterSelection.reference.chainId} · Escrow {currentCounterSelection.reference.escrow}</p>
            {counterResolved?.selection !== currentCounterSelection ? <p role="status">Loading counter-offer...</p>
              : counterResolved.error ? <p role="alert">{counterResolved.error}</p>
              : counterResolved.target ? <CounterTradeV2ParticipantControls runtime={counterResolved.target} ownerAddress={counterResolved.target.ownerAddress}
                proposalId={currentCounterSelection.reference.id} tokenInfoByKey={customTradeTokenInfoByAddress} ensureTokenInfo={ensureOtcV2TokenInfo}
                confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
                onBusyChange={busy => { setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy }); if (!busy) void counterActivity.refresh(); }}
                actionInProgress={creatingTrade || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)} /> : null}
          </section> : null}
          {myTradesSelectionEmpty ? (
            <div className="p2p-terminal-selection-empty">
              <WalletCards size={30} aria-hidden="true" />
              <strong>Select a trade</strong>
              <p>Choose from the list to view details.</p>
            </div>
          ) : null}
          {createdTradeId !== null && route.view === 'trade' && createdTradeLink && createdTradeId === route.tradeId ? (
            <TradeTerminalCreatedNotice
              createdTradeId={createdTradeId}
              escrowContract={routeEscrowContract ?? tradeComposerSendContract.address}
              resolvedRouteAccessSecret={resolvedRouteAccessSecret}
              lastCopiedKey={lastCopiedKey}
              createdTradeCopyKey={createdTradeCopyKey}
              onCopyCreatedTradeLink={() => copyWithFeedback(createdTradeLink, createdTradeCopyKey).catch(() => {})}
            />
          ) : null}
          {route.linkV2Reference && walletHasAes && sharedWalletSession?.otcV2ActionRuntime?.link ? <LinkTradeV2OwnerControls
            key={`${walletKey}:${chainId}:${route.linkV2Reference.id}`}
            runtime={sharedWalletSession.otcV2ActionRuntime.link}
            reference={route.linkV2Reference}
            tokenInfoByKey={customTradeTokenInfoByAddress}
            ensureTokenInfo={ensureOtcV2TokenInfo}
            confirmFunding={ensureTradeFunding}
            runWalletFlow={runTradeWalletPromptFlow}
            onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })}
          /> : null}
          {route.linkV2Reference ? <LinkTradeV2Terminal
            reference={route.linkV2Reference}
            secret={route.accessSecret}
            readContext={linkTradeV2ReadContext ?? sharedWalletSession?.otcV2ActionRuntime?.link?.readContext}
            resolveReadContext={sharedWalletSession?.otcV2ActionRuntime?.resolveLinkReadContext}
            tokenInfoByKey={customTradeTokenInfoByAddress}
            ensureTokenInfo={ensureOtcV2TokenInfo}
            renderFill={walletHasAes && sharedWalletSession?.otcV2ActionRuntime?.link ? review => review.reference.chainId === sharedWalletSession.otcV2ActionRuntime!.link!.readContext.deployment.chainId &&
              review.reference.escrow === sharedWalletSession.otcV2ActionRuntime!.link!.readContext.deployment.contractAddress ? <LinkTradeV2FillControls
              review={review} runtime={sharedWalletSession.otcV2ActionRuntime!.link!} ownerAddress={walletKey}
              tokenInfoByKey={customTradeTokenInfoByAddress}
              actionInProgress={creatingTrade || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)}
              confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
              onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })}
            /> : null : undefined}
            renderCounter={walletHasAes && sharedWalletSession?.otcV2ActionRuntime?.counter ? review => <CounterTradeV2Controls
              review={review} runtime={sharedWalletSession.otcV2ActionRuntime!.counter!} ownerAddress={walletKey}
              tokenInfoByKey={customTradeTokenInfoByAddress} ensureTokenInfo={ensureOtcV2TokenInfo}
              actionInProgress={creatingTrade || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)}
              confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
              onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })}
            /> : undefined}
            renderBalance={walletHasAes && selectedBalanceRuntime ? review => review.maker !== walletKey &&
              review.reference.chainId === balanceReference?.chainId && review.reference.escrow === balanceReference.contractAddress && review.reference.id === balanceReference.orderId ? <TradeBalanceDisclosureV2
              key={`${walletKey}:${review.reference.id}`} runtime={selectedBalanceRuntime} orderId={review.reference.id}
              tokenInfoByKey={customTradeTokenInfoByAddress} ensureTokenInfo={ensureOtcV2TokenInfo} confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
              actionInProgress={creatingTrade || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)}
              onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })} /> : null : undefined}
          /> : <TradeTerminalRouteStatus
            routeView={route.view}
            routeError={route.routeError}
            detailTradeError={detailTradeError}
            canRetryRouteTrade={routeUsesOtcV2 && routeTradeId !== null}
            loadingDetailTrade={loadingDetailTrade}
            terminalRouteDetailPending={terminalRouteDetailPending}
            onRefreshTradeDetail={() => {
              if (routeTradeId !== null) {
                refreshTradeDetail(routeTradeId, routeEscrowContract).catch(() => {});
              }
            }}
            onFocusTradeLinkInput={focusTradeLinkInput}
            onOpenDesk={() => navigateToTradePath(buildCurrentTradeSurfacePath('public'))}
          />}
          {terminalHasTradeContent && (route.view === 'mine' || !routeHasUnsupportedContract) ? (
            <AppTabList className="p2p-terminal-view-tabs" label="Trade terminal view" value={terminalPanelTab} onChange={setTerminalPanelTab}>
              <AppTab value="overview">Overview</AppTab>
              <AppTab value="activity">Activity</AppTab>
            </AppTabList>
          ) : null}
          {!terminalShowsOpenPanel && terminalPanelTrade && (route.view === 'mine' || !routeHasUnsupportedContract) ? (
            <div className="p2p-terminal-view-panel" role="tabpanel" aria-label={terminalPanelTab === 'overview' ? 'Trade overview' : 'Trade activity'}>
              {terminalPanelTab === 'overview' ? (
                <>
                  <TradeTerminalRenderer snapshot={terminalPanelTrade} {...tradeTerminalRendererProps} />
                  {walletHasAes && (terminalPanelTrade.v2?.protocol === 'standard-v2' || terminalPanelTrade.v2?.protocol === 'private-v2' && 'privateBook' in terminalPanelTrade) && sharedWalletSession?.otcV2ActionRuntime?.counter ? <CounterTradeV2Controls
                    bookTrade={terminalPanelTrade} runtime={sharedWalletSession.otcV2ActionRuntime.counter} ownerAddress={walletKey}
                    tokenInfoByKey={customTradeTokenInfoByAddress} ensureTokenInfo={ensureOtcV2TokenInfo}
                    actionInProgress={creatingTrade || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)}
                    confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
                    onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })}
                  /> : null}
                </>
              ) : (
                <TradeTerminalHistoryRenderer
                  snapshot={terminalPanelTrade}
                  terminalHistoryConfigParams={terminalHistoryConfigParams}
                  renderActionNotice={renderP2PActionNotice}
                  embedded
                />
              )}
            </div>
          ) : null}
          {bookRecoveryRow}
          {shownTradeActionError ? <p className="standalone-trade-error">{shownTradeActionError}</p> : null}
        </section>
      ) : null}

      {route.view === 'mine' && !showStrategyRecovery && sharedWalletSession?.otcV2ActionRuntime?.priorBookRecovery ?
        <PendingTradeRecoveryDisclosure key={`prior-book:${walletKey}:${chainId}`} label="Recover funds from Build 13">
          <PrivateBookV2RecoveryPanel prior runtime={sharedWalletSession.otcV2ActionRuntime}
            ownerAddress={walletAddress} privacyUnlocked={walletHasAes}
            actionInProgress={creatingTrade || Boolean(processingTradeActionId) || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy)}
            tokenInfoByKey={customTradeTokenInfoByAddress} ensureTokenInfo={ensureOtcV2TokenInfo}
            confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
            onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })}
            onConfirmed={() => { refreshOneOffV2Trades(); }} />
        </PendingTradeRecoveryDisclosure> : null}
      {route.view === 'mine' && !showStrategyRecovery ? <details className="p2p-fund-recovery">
        <summary>Recover existing strategy funds</summary>
        <p>Withdraw or refund funds from earlier strategy orders. New strategy orders are disabled.</p>
        <button type="button" className="standalone-trade-secondary-btn" disabled={tradingHeaderDisabled}
          onClick={() => navigateToTradePath(buildPrivateLiquidityWorkspacePath('mine'))}>Strategy position exits</button>
        <button type="button" className="standalone-trade-secondary-btn" disabled={tradingHeaderDisabled}
          onClick={() => navigateToTradePath(buildPrivateLiquidityWorkspacePath('intents', 'mine'))}>Hidden limit refunds</button>
      </details> : null}
      {route.view === 'mine' && !showStrategyRecovery ? (
        <TradeMyTradesSection
          loadingMyTrades={loadingMyTrades}
          myTradesCount={myTrades.length}
          myTradesError={myTradesError}
          historyHasMore={hasMoreOtcTradeHistoryV2}
          historyComplete={completeOtcTradeHistoryV2}
          historyLoading={loadingOtcTradeHistoryV2}
          historyError={otcTradeHistoryV2Error}
          onLoadOlderHistory={loadOlderOtcTradeHistoryV2}
          privateTradesLocked={Boolean(walletAddress && !walletHasAes)}
          onUnlockPrivacy={sharedWalletActions?.unlockPrivacy ? () => sharedWalletActions.unlockPrivacy() : undefined}
          myTradeGroupOptions={myTradeGroupOptions}
          selectedMyTradeGroup={selectedMyTradeGroup}
          selectedTradeKey={selectedMyTradeDetailKey}
          hasActiveDeskFilters={hasActiveDeskFilters}
          mobileTradeFiltersOpen={mobileTradeFiltersOpen}
          activeAdvancedTradeFilterCount={activeAdvancedTradeFilterCount}
          tradeSearchSummary={tradeSearchSummary}
          tradeSearchInput={tradeSearchInput}
          tradeSearchPlaceholder={tradeSearchPlaceholder}
          tradeTypeFilter={tradeTypeFilter}
          tradeTypeFilterOptions={tradeTypeFilterOptions}
          tradeSortMode={tradeSortMode}
          canOpenMyTradeTerminal={canOpenMyTradeTerminal}
          openMyTradeTerminal={(...args) => { setCounterSelection(null); setLinkSelectionVersion(version => version + 1); openMyTradeTerminal(...args); }}
          onRefreshMyTrades={() => { void refreshMyTrades().catch(() => {}); void linkActivity.refresh(); void counterActivity.refresh(); }}
          onSelectGroup={setMyTradeGroupView}
          currentPairLabel={currentTradePairLabel}
          pairScope={tradePairFilter === 'all' ? 'all' : 'current'}
          onPairScopeChange={(scope) => setTradePairFilter(scope === 'all' ? 'all' : currentTradePairFilterKey)}
          onClearFilters={clearTradeDeskFilters}
          onSearchInputChange={setTradeSearchInput}
          onClearSearch={() => setTradeSearchInput('')}
          onToggleMobileFilters={() => setMobileTradeFiltersOpen((isOpen) => !isOpen)}
          onTypeFilterChange={(value) => setTradeTypeFilter(value as TradeDeskTypeFilter)}
          onSortModeChange={(value) => setTradeSortMode(value as TradeDeskSortMode)}
          onCreateOffer={openLimitOrderFromSwapPair}
          additionalActiveCount={(linkActivity.snapshot?.orders.filter(order => order.status === 'Open').length ?? 0) + (counterActivity.snapshot?.orders.filter(order => order.status === 1).length ?? 0)}
          additionalReceivedCount={counterActivity.snapshot?.orders.filter(order => order.status === 1 && order.taker === walletKey).length ?? 0}
          additionalHistoryCount={(linkActivity.snapshot?.history.length ?? 0) + (counterActivity.snapshot?.history.length ?? 0)}
          additionalPending={initializingOtcV2Actions || participantReadPassPending}
          additionalIncomplete={Boolean(walletHasAes && (sharedWalletSession?.otcV2ActionRuntime?.link && (!linkActivity.snapshot?.complete || linkActivity.error) || sharedWalletSession?.otcV2ActionRuntime?.counter && (!counterActivity.snapshot?.complete || counterActivity.error)))}
          renderAdditionalTrades={walletHasAes && sharedWalletSession?.otcV2ActionRuntime?.link ? (lifecycle, activeFilter) => <><LinkTradeV2Activity
            activity={linkActivity} runtime={sharedWalletSession.otcV2ActionRuntime!.link!} lifecycle={lifecycle} activeFilter={activeFilter}
            selectionVersion={linkSelectionVersion} onSelect={() => { setCounterSelection(null); setSelectedMyTradeDetailKey(''); }}
            tokenInfoByKey={customTradeTokenInfoByAddress} ensureTokenInfo={ensureOtcV2TokenInfo}
            search={tradeSearchInput} pairFilter={tradePairFilter} typeFilter={tradeTypeFilter} sortMode={tradeSortMode}
            confirmFunding={ensureTradeFunding} runWalletFlow={runTradeWalletPromptFlow}
            onBusyChange={busy => setLinkOwnerActionState(previous => !busy && previous?.wallet !== walletKey ? previous : { wallet: walletKey, busy })}
          />{sharedWalletSession?.otcV2ActionRuntime?.counter ? <CounterTradeV2Activity
            activity={counterActivity} runtime={sharedWalletSession.otcV2ActionRuntime.counter} lifecycle={lifecycle} activeFilter={activeFilter}
            tokenInfoByKey={customTradeTokenInfoByAddress}
            search={tradeSearchInput} pairFilter={tradePairFilter} typeFilter={tradeTypeFilter} sortMode={tradeSortMode}
            actionInProgress={creatingTrade || Boolean(linkOwnerActionState?.wallet === walletKey && linkOwnerActionState.busy) || Boolean(currentCounterSelection && counterResolved?.selection !== currentCounterSelection)}
            onSelect={(reference, root, selectedLifecycle) => { setSelectedMyTradeDetailKey(''); setLinkSelectionVersion(version => version + 1); setEmptyTerminalDrawerOpen(false); setCounterSelection({ reference: { chainId: reference.chainId, escrow: reference.escrow, id: reference.id }, root, lifecycle: selectedLifecycle, group: myTradeGroupView }); }}
          /> : null}</> : undefined}
          {...tradeOrderCardProps}
        />
      ) : null}

      <TradeActionConfirmModal
        confirmation={tradeActionConfirmation}
        onCancel={() => resolveTradeActionConfirmation(false)}
        onConfirm={() => resolveTradeActionConfirmation(true)}
      />
    </main>
    </>
  );
}
