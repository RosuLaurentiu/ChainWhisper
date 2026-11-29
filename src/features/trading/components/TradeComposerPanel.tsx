import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { flushSync } from 'react-dom';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import {
  COTI_NETWORK,
  isWalletAddress,
  shortenAddress,
  type TradeFeeModeSelection
} from '../../../lib/appShared';
import { CURRENT_P2P_BINDING } from '../../../lib/currentP2PBinding';
import type { CarbonPairReferenceDisplay } from '../../../lib/carbonMarketPrice';
import type { TradePricingField } from '../../../lib/tradePricing';
import { describedByIds } from '../../../shared/components/a11y';
import { AppTab, AppTabList } from '../../../shared/ui/AppTabs';
import { AppTooltip } from '../../../shared/ui/AppTooltip';

export type TradeComposerTokenOption = {
  value: string;
  label: string;
  symbol?: string;
  kindLabel?: 'Native' | 'Public' | 'Private';
  addressLabel?: string;
  verificationLabel?: string;
};

type TradeComposerPanelProps = {
  validationDisplayMode?: 'immediate' | 'after-interaction';
  feeMode: TradeFeeModeSelection;
  onFeeModeChange: (value: TradeFeeModeSelection) => void;
  feeSummaryLabel: string;
  feeError?: string;
  offerTokenOptions: TradeComposerTokenOption[];
  requestTokenOptions: TradeComposerTokenOption[];
  offerTokenSelection: string;
  onOfferTokenSelectionChange: (value: string) => void;
  requestTokenSelection: string;
  onRequestTokenSelectionChange: (value: string) => void;
  offerAssetError?: string;
  requestAssetError?: string;
  offerCustomAddress: string;
  onOfferCustomAddressChange: (value: string) => void;
  requestCustomAddress: string;
  onRequestCustomAddressChange: (value: string) => void;
  offerCustomMetaLabel: string;
  requestCustomMetaLabel: string;
  offerVerifyUrl?: string;
  requestVerifyUrl?: string;
  offerAmountInput: string;
  onOfferAmountInputChange: (value: string) => void;
  requestAmountInput: string;
  onRequestAmountInputChange: (value: string) => void;
  offerAmountLabel?: string;
  requestAmountLabel?: string;
  offerAmountPlaceholder?: string;
  requestAmountPlaceholder?: string;
  offerAmountError?: string;
  requestAmountError?: string;
  priceInput?: string;
  onPriceInputChange?: (value: string) => void;
  onPriceReverseInputChange?: (value: string) => void;
  priceLabel?: string;
  pricePlaceholder?: string;
  priceReference?: CarbonPairReferenceDisplay | null;
  priceReverseInput?: string;
  priceError?: string;
  priceReverseReference?: CarbonPairReferenceDisplay | null;
  priceReverseSummaryLabel?: string;
  priceSummaryLabel?: string;
  priceDisplayInverted?: boolean;
  onPriceDisplayInvertedChange?: (inverted: boolean) => void;
  priceHelpText?: string;
  pricePlacement?: 'bottom' | 'sell-side' | 'top';
  showPriceRatioPreview?: boolean;
  canUseMaxOfferAmount?: boolean;
  onUseMaxOfferAmount?: () => void;
  offerAmountSummaryLabel: string;
  requestAmountSummaryLabel: string;
  offerBalanceSummaryLabel: string;
  requestBalanceSummaryLabel?: string;
  offerBalanceBreakdownLabel?: string;
  requestBalanceBreakdownLabel?: string;
  pricingSourceFields?: TradePricingField[];
  pairTokensLocked?: boolean;
  displayedTradeSide?: 'buy' | 'sell';
  displayedTradeBaseSymbol?: string;
  onSwapSides?: () => void;
  swapDisabled?: boolean;
  tradePreviewLabel?: string;
  tradeRateLabel?: string;
  tradeReverseRateLabel?: string;
  expiresHoursInput: string;
  onExpiresHoursInputChange: (value: string) => void;
  expiresNever?: boolean;
  onExpiresNeverChange?: (value: boolean) => void;
  expiryError?: string;
  privateTokenAmounts?: boolean;
  hidePrivateLiquidity?: boolean;
  canHidePrivateLiquidity?: boolean;
  hiddenLiquidityUnavailableMessage?: string;
  tradeVisibility?: 'public' | 'unlisted' | 'direct';
  onHidePrivateLiquidityChange?: (value: boolean) => void;
  sending: boolean;
  canSend: boolean;
  title?: string;
  metaLabel?: string;
  escrowContractAddress?: string;
  escrowContractLabel?: string;
  safetyNote?: string;
  sendLabel?: string;
  sendingLabel?: string;
  sendTitle?: string;
  submissionBlocked?: boolean;
  actionNotice?: ReactNode;
  /** CW-187: the recovery row of a saved Book request. It shows above the main action while that request holds new sends. */
  holdRow?: ReactNode;
  /** CW-188: the user changed a field. The page then removes the link of an earlier created trade. */
  onUserEdit?: () => void;
  settingsSlot?: ReactNode;
  showHeader?: boolean;
  onSendTradeOffer: () => void;
  generalError?: string;
  validationMessage?: string;
};

type TradeComposerValidationField = 'offerAsset' | 'requestAsset' | 'offerAmount' | 'requestAmount' | 'expiry';

const normalizeActionPhrase = (label: string): string => label.trim().toLowerCase() || 'continue';

const resolveSendReadinessLabel = ({
  canSend,
  sending,
  sendLabel,
  sendingLabel,
  validationMessage
}: {
  canSend: boolean;
  sending: boolean;
  sendLabel: string;
  sendingLabel: string;
  validationMessage?: string;
}): string => {
  if (sending) {
    return sendingLabel;
  }
  if (canSend) {
    return `Ready to ${normalizeActionPhrase(sendLabel)}`;
  }

  const message = validationMessage?.trim();
  if (!message) {
    return 'Complete required fields';
  }

  const normalizedMessage = message.toLowerCase();
  if (normalizedMessage.includes('connect your wallet')) {
    return 'Connect wallet to continue';
  }
  if (normalizedMessage.includes('switch to coti')) {
    return 'Switch to COTI network';
  }
  if (
    normalizedMessage.includes('loading token') ||
    normalizedMessage.includes('loading trade fee') ||
    normalizedMessage.includes('unable to read')
  ) {
    return 'Loading token balance';
  }
  if (normalizedMessage.includes('unlock privacy') || normalizedMessage.includes('refresh privacy')) {
    return 'Unlock privacy to continue';
  }

  return message;
};

const isDeferredSendValidationMessage = (validationMessage?: string): boolean => {
  const normalizedMessage = validationMessage?.trim().toLowerCase() ?? '';
  if (!normalizedMessage) {
    return false;
  }

  return (
    normalizedMessage.includes('loading token') ||
    normalizedMessage.includes('loading trade fee') ||
    normalizedMessage.includes('unable to read') ||
    normalizedMessage.includes('balance yet')
  );
};

const isHardSendReadinessBlock = (validationMessage?: string): boolean => {
  const normalizedMessage = validationMessage?.trim().toLowerCase() ?? '';
  if (!normalizedMessage) return false;
  return (
    normalizedMessage.includes('connect your wallet') ||
    normalizedMessage.includes('switch to coti') ||
    normalizedMessage.includes('unlock privacy') ||
    normalizedMessage.includes('refresh privacy') ||
    normalizedMessage.includes('loading token') ||
    normalizedMessage.includes('loading trade fee') ||
    normalizedMessage.includes('unable to read') ||
    normalizedMessage.includes('balance yet') ||
    normalizedMessage.includes('insufficient balance')
  );
};

function ChevronIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" width="14" height="14">
      <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  );
}

type TradeTokenScope = 'public' | 'private';

const FEE_VARIANCE_NOTE = 'Fee may vary before submit.';
const explorerLabel = 'View token on explorer';

const stripTokenCheckmark = (value: string): string => value.replace(/^[\s\u2713]+/, '').trim();

const parseTokenLabel = (option?: TradeComposerTokenOption): { symbol: string; kindLabel: string } => {
  if (!option) {
    return { symbol: 'Select token', kindLabel: 'Whitelisted' };
  }
  const cleanLabel = stripTokenCheckmark(option.label);
  const kindMatch = cleanLabel.match(/\(([^)]+)\)/);
  const parsedSymbol = cleanLabel.replace(/\s*\([^)]+\)\s*$/, '').trim();
  const symbol = (option.symbol ?? parsedSymbol) || option.value;
  const rawKindLabel = option.kindLabel ?? (kindMatch?.[1] ? kindMatch[1].replace(/^ecosystem$/i, 'Public') : 'Whitelisted');
  return {
    symbol,
    kindLabel: rawKindLabel.charAt(0).toUpperCase() + rawKindLabel.slice(1)
  };
};

// Owner decision 2026-11-18: private is the normal token kind and shows no label; public, native and other kinds
// keep theirs so a public leg stays visible.
const shownKindLabel = (kindLabel: string): string | null => kindLabel === 'Private' ? null : kindLabel;

const resolveTokenOptionScope = (option?: TradeComposerTokenOption): TradeTokenScope => {
  if (!option) return 'public';
  const label = option.label.toLowerCase();
  if (option.kindLabel === 'Private' || option.value === 'pwisp' || label.includes('(private)')) {
    return 'private';
  }
  return 'public';
};

const resolveTokenAddressLabel = (option?: TradeComposerTokenOption): string => {
  if (!option) {
    return 'Choose from the approved token list.';
  }
  if (option.addressLabel) {
    return option.addressLabel;
  }
  if (isWalletAddress(option.value)) {
    return `CA ${shortenAddress(option.value)}`;
  }
  if (option.value === 'coti') {
    return 'COTI Mainnet native asset';
  }
  return 'Whitelisted token';
};

const resolveTokenVerificationLabel = (option?: TradeComposerTokenOption, balanceLabel?: string): string => {
  if (!option) {
    return 'Select whitelisted token';
  }
  if (balanceLabel?.trim().startsWith('--')) {
    return 'Balance pending';
  }
  if (option.value === 'coti') {
    return 'Native asset';
  }
  return 'Whitelisted';
};

export function TradeTokenSelect({
  options,
  value,
  onChange,
  excludedValues = [],
  disabled,
  invalid,
  describedBy,
  balanceLabel,
  verifyUrl
}: {
  options: TradeComposerTokenOption[];
  value: string;
  onChange: (value: string) => void;
  excludedValues?: string[];
  disabled?: boolean;
  invalid?: boolean;
  /** Id of the shown error for this field. */
  describedBy?: string;
  balanceLabel?: string;
  verifyUrl?: string;
}) {
  const [open, setOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [activeScope, setActiveScope] = useState<TradeTokenScope>('public');
  const containerRef = useRef<HTMLDivElement>(null);
  const selectedOption = options.find((o) => o.value === value);
  const selectedDisplay = parseTokenLabel(selectedOption);
  const selectedVerificationLabel = resolveTokenVerificationLabel(selectedOption, balanceLabel);
  const selectedAddressLabel = resolveTokenAddressLabel(selectedOption);
  const normalizedSearch = searchInput.trim().toLowerCase();
  const excludedValueSet = new Set(excludedValues.map((excludedValue) => excludedValue.trim().toLowerCase()).filter(Boolean));
  const selectableOptions = options.filter((option) => !excludedValueSet.has(option.value.trim().toLowerCase()));
  const publicCount = selectableOptions.filter((option) => resolveTokenOptionScope(option) === 'public').length;
  const privateCount = selectableOptions.filter((option) => resolveTokenOptionScope(option) === 'private').length;
  const filteredOptions = selectableOptions.filter((option) => {
    if (resolveTokenOptionScope(option) !== activeScope) return false;
    if (!normalizedSearch) return true;
    return `${option.label} ${option.value}`.toLowerCase().includes(normalizedSearch);
  });
  const selectOption = (option: TradeComposerTokenOption) => {
    flushSync(() => {
      setOpen(false);
      setSearchInput('');
      setActiveScope(resolveTokenOptionScope(option));
    });
    onChange(option.value);
  };

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setSearchInput('');
    setActiveScope(resolveTokenOptionScope(selectedOption));
  }, [open, selectedOption?.value]);

  return (
    <div
      ref={containerRef}
      className={[
        'trade-token-select',
        open ? 'open' : '',
        invalid ? 'invalid' : ''
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <button
        type="button"
        className="trade-token-select-trigger"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-describedby={describedBy}
      >
        <span className="trade-token-select-trigger-copy">
          <strong>{selectedDisplay.symbol}</strong>
          {shownKindLabel(selectedDisplay.kindLabel) ? <small>{selectedDisplay.kindLabel}</small> : null}
        </span>
        <ChevronIcon />
      </button>
      <div
        className={`trade-token-select-state ${
          selectedVerificationLabel === 'Balance pending' ? 'is-pending' : 'is-ready'
        }`}
      >
        <span>{selectedVerificationLabel}</span>
        {verifyUrl ? (
          <AppTooltip text={explorerLabel}>
            <a href={verifyUrl} target="_blank" rel="noreferrer">
              {selectedAddressLabel}
            </a>
          </AppTooltip>
        ) : (
          <small>{selectedAddressLabel}</small>
        )}
      </div>
      {open ? (
        <div className="trade-token-select-dropdown">
          <div className="trade-token-select-search">
            <input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={`Search ${activeScope} tokens`}
              aria-label="Search trade tokens"
            />
            <AppTabList className="trade-token-select-tabs" label="Token type" value={activeScope} onChange={setActiveScope}>
              <AppTab value="public" data-token-scope="public">
                Public <span>{publicCount}</span>
              </AppTab>
              <AppTab value="private" data-token-scope="private">
                Private <span>{privateCount}</span>
              </AppTab>
            </AppTabList>
          </div>
          <ul className="trade-token-select-list" role="listbox">
            {filteredOptions.length > 0 ? (
              filteredOptions.map((option) => {
                const display = parseTokenLabel(option);
                const isVerified = option.label.trim().startsWith('\u2713') || Boolean(option.verificationLabel);
                return (
                  <li
                    key={option.value}
                    role="option"
                    tabIndex={0}
                    aria-selected={option.value === value}
                    className={[
                      'trade-token-select-option',
                      option.value === value ? 'selected' : '',
                      isVerified ? 'verified' : ''
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onPointerDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      selectOption(option);
                    }}
                    onClick={(event) => {
                      if (event.detail === 0) {
                        selectOption(option);
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        selectOption(option);
                      }
                    }}
                  >
                    <span className="trade-token-select-option-main">
                      <strong>{display.symbol}</strong>
                      <small>{resolveTokenAddressLabel(option)}</small>
                    </span>
                    {shownKindLabel(display.kindLabel) ? <span className="trade-token-select-option-kind">{display.kindLabel}</span> : null}
                  </li>
                );
              })
            ) : (
              <li className="trade-token-select-empty">No other {activeScope} tokens match that search.</li>
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function TradeSwapIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M3 8.5h12.5l-2.8-2.8 1.45-1.45L19.55 9l-5.4 4.75-1.45-1.45 2.8-2.8H3z"
        fill="currentColor"
        stroke="rgba(10, 10, 16, 0.9)"
        strokeWidth="0.8"
        strokeLinejoin="round"
        paintOrder="stroke"
      />
      <path
        d="M21 15.5H8.5l2.8 2.8-1.45 1.45L4.45 15l5.4-4.75 1.45 1.45-2.8 2.8H21z"
        fill="currentColor"
        stroke="rgba(10, 10, 16, 0.9)"
        strokeWidth="0.8"
        strokeLinejoin="round"
        paintOrder="stroke"
      />
    </svg>
  );
}

export default function TradeComposerPanel({
  validationDisplayMode = 'immediate',
  feeMode,
  onFeeModeChange,
  feeSummaryLabel,
  feeError,
  offerTokenOptions,
  requestTokenOptions,
  offerTokenSelection,
  onOfferTokenSelectionChange,
  requestTokenSelection,
  onRequestTokenSelectionChange,
  offerAssetError,
  requestAssetError,
  offerCustomAddress,
  onOfferCustomAddressChange,
  requestCustomAddress,
  onRequestCustomAddressChange,
  offerCustomMetaLabel,
  requestCustomMetaLabel,
  offerVerifyUrl,
  requestVerifyUrl,
  offerAmountInput,
  onOfferAmountInputChange,
  requestAmountInput,
  onRequestAmountInputChange,
  offerAmountLabel = 'Amount',
  requestAmountLabel = 'Amount',
  offerAmountPlaceholder = 'Amount to send',
  requestAmountPlaceholder = 'Amount you want',
  offerAmountError,
  requestAmountError,
  priceInput = '',
  onPriceInputChange,
  onPriceReverseInputChange,
  priceLabel = 'Price',
  pricePlaceholder = 'quote per base',
  priceReference = null,
  priceReverseInput = '',
  priceError = '',
  priceReverseReference = null,
  priceReverseSummaryLabel = '',
  priceSummaryLabel = '',
  priceDisplayInverted,
  onPriceDisplayInvertedChange,
  priceHelpText = 'Fill any two fields; the third updates automatically.',
  pricePlacement = 'bottom',
  showPriceRatioPreview = false,
  canUseMaxOfferAmount,
  onUseMaxOfferAmount,
  offerAmountSummaryLabel,
  requestAmountSummaryLabel,
  offerBalanceSummaryLabel,
  requestBalanceSummaryLabel = '--',
  offerBalanceBreakdownLabel,
  requestBalanceBreakdownLabel,
  pricingSourceFields = [],
  pairTokensLocked = false,
  displayedTradeSide,
  displayedTradeBaseSymbol,
  onSwapSides,
  swapDisabled,
  tradePreviewLabel,
  tradeRateLabel,
  tradeReverseRateLabel,
  expiresHoursInput,
  onExpiresHoursInputChange,
  expiresNever = false,
  onExpiresNeverChange,
  expiryError,
  privateTokenAmounts = false,
  hidePrivateLiquidity = false,
  canHidePrivateLiquidity = false,
  hiddenLiquidityUnavailableMessage = '',
  tradeVisibility = 'public',
  onHidePrivateLiquidityChange,
  sending,
  canSend,
  title = 'Trade offer',
  metaLabel = 'Private terms, on-chain escrow',
  // Callers without an explicit contract (the Direct chat composer) send to Direct V2.
  escrowContractAddress = CURRENT_P2P_BINDING.deployments['direct-v2'].contractAddress,
  escrowContractLabel = 'Direct escrow',
  sendLabel = 'Send Trade',
  sendingLabel = 'Creating...',
  sendTitle = 'Create the escrow trade and send the encrypted offer to this chat.',
  submissionBlocked = false,
  actionNotice,
  holdRow,
  onUserEdit,
  settingsSlot,
  showHeader = true,
  onSendTradeOffer,
  generalError,
  validationMessage
}: TradeComposerPanelProps) {
  const priceInputId = useId();
  const termsHelpId = `${priceInputId}-terms-help`;
  const errorId = (field: string) => `${priceInputId}-${field}-error`;
  const showOfferCustomToken = offerTokenSelection.startsWith('custom');
  const showRequestCustomToken = requestTokenSelection.startsWith('custom');
  const selectedOfferDisplay = parseTokenLabel(offerTokenOptions.find((option) => option.value === offerTokenSelection));
  const selectedRequestDisplay = parseTokenLabel(requestTokenOptions.find((option) => option.value === requestTokenSelection));
  const showDirectionControl = Boolean(displayedTradeSide && displayedTradeBaseSymbol && onSwapSides);
  const compactFeeSummaryLabel = feeSummaryLabel.replace(/^fee:\s*/i, '').trim();
  const hasTradePreview = Boolean(tradePreviewLabel || tradeRateLabel || showPriceRatioPreview);
  const escrowContractUrl = `${COTI_NETWORK.blockExplorerUrl}/address/${escrowContractAddress}`;
  const escrowContractTitleLabel = escrowContractLabel.toLowerCase().includes('contract')
    ? escrowContractLabel
    : `${escrowContractLabel} contract`;
  const [localShowReverseRate, setLocalShowReverseRate] = useState(false);
  const [touchedFields, setTouchedFields] = useState<Partial<Record<TradeComposerValidationField, boolean>>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [sendWhenReady, setSendWhenReady] = useState(false);
  const [localShowReversePriceDisplay, setLocalShowReversePriceDisplay] = useState(false);
  const orientationIsControlled = priceDisplayInverted !== undefined;
  const showReversePriceDisplay = orientationIsControlled
    ? priceDisplayInverted
    : localShowReversePriceDisplay;
  const showReverseRate = orientationIsControlled
    ? priceDisplayInverted
    : localShowReverseRate;
  const setPriceOrientation = (next: boolean) => {
    if (orientationIsControlled) {
      onPriceDisplayInvertedChange?.(next);
      return;
    }
    setLocalShowReversePriceDisplay(next);
    setLocalShowReverseRate(next);
  };
  const visibleTradeRateLabel = showReverseRate && tradeReverseRateLabel ? tradeReverseRateLabel : tradeRateLabel;
  const canTogglePriceDisplay = Boolean(priceReverseSummaryLabel);
  const showInvertedPriceDisplay = showReversePriceDisplay && canTogglePriceDisplay;
  const displayedPriceSummaryLabel =
    showInvertedPriceDisplay && priceReverseSummaryLabel ? priceReverseSummaryLabel : priceSummaryLabel;
  const displayedPriceReference =
    showInvertedPriceDisplay && priceReverseReference ? priceReverseReference : priceReference;
  const displayedPriceInput = showInvertedPriceDisplay && priceReverseInput.trim() ? priceReverseInput : priceInput;
  const showHiddenLiquidityToggle = Boolean(onHidePrivateLiquidityChange);
  const privateBudgetChoiceRequired = privateTokenAmounts && canHidePrivateLiquidity && !hidePrivateLiquidity;
  const privateLiquidityStateLabel = privateBudgetChoiceRequired ? 'Choose hidden budget' : privateTokenAmounts
    ? tradeVisibility === 'public' ? 'Private-token budget hidden' : 'Encrypted offer terms'
    : hidePrivateLiquidity
    ? 'Private-token amounts hidden'
    : canHidePrivateLiquidity
      ? 'Private-token amounts visible'
      : 'Amounts visible';
  const privateLiquidityHelpText = privateBudgetChoiceRequired
    ? 'Choose Hide budget before creating. Set sharing after creation in Manage offer.'
    : tradeVisibility !== 'public' && (privateTokenAmounts || canHidePrivateLiquidity)
    ? 'Offer terms are encrypted on-chain. Public-token transfers can reveal amounts. Review the agreed terms before signing. Share the escrow balance after creation in Manage offer.'
    : privateTokenAmounts || hidePrivateLiquidity
    ? 'Public views show the price ratio; private-token order size and fill amounts stay hidden. Publish the original budget after creation in Manage offer.'
    : canHidePrivateLiquidity
      ? 'Public views can show the entered order size; private-token transfers and receipts still use COTI privacy.'
      : hiddenLiquidityUnavailableMessage || 'Budget privacy requires the token you sell to be private.';
  const privateLiquidityPanelClassName = [
    'trade-compose-privacy-panel',
    privateTokenAmounts || hidePrivateLiquidity ? 'is-private trade-compose-privacy-panel-active' : '',
    !privateTokenAmounts && !canHidePrivateLiquidity && !hidePrivateLiquidity ? 'trade-compose-privacy-panel-disabled' : ''
  ]
    .filter(Boolean)
    .join(' ');
  const showPriceInput = Boolean(onPriceInputChange);
  const validationAfterInteraction = validationDisplayMode === 'after-interaction';
  const markTouched = (field: TradeComposerValidationField) => {
    if (!validationAfterInteraction) return;
    setTouchedFields((previous) => (previous[field] ? previous : { ...previous, [field]: true }));
  };
  const edited = (field: TradeComposerValidationField) => { markTouched(field); onUserEdit?.(); };
  const shouldShowError = (field: TradeComposerValidationField, error?: string) =>
    Boolean(error) && (!validationAfterInteraction || submitAttempted || touchedFields[field]);
  const showOfferAssetError = shouldShowError('offerAsset', offerAssetError);
  const showRequestAssetError = shouldShowError('requestAsset', requestAssetError);
  const showOfferAmountError = shouldShowError('offerAmount', offerAmountError);
  const showRequestAmountError = shouldShowError('requestAmount', requestAmountError);
  const showExpiryError = shouldShowError('expiry', expiryError);
  const hardReadinessBlocked = privateBudgetChoiceRequired || !canSend && isHardSendReadinessBlock(validationMessage);
  const sendButtonDisabled = submissionBlocked || hardReadinessBlocked || sending || !canSend;
  const showSendDisabledStyle = sendButtonDisabled && !sending;
  const sendButtonClassName = [
    showSendDisabledStyle ? 'trade-compose-send trade-compose-send-disabled' : 'trade-compose-send',
    sending ? 'p2p-action-pending' : ''
  ]
    .filter(Boolean)
    .join(' ');
  const sendReadinessLabel = privateBudgetChoiceRequired ? 'Choose Hide budget in Advanced options.' : resolveSendReadinessLabel({
    canSend,
    sending,
    sendLabel,
    sendingLabel,
    validationMessage
  });
  const sendReadinessClassName = [
    'trade-compose-readiness',
    sending || sendWhenReady
      ? 'trade-compose-readiness-busy'
      : canSend && !privateBudgetChoiceRequired
        ? 'trade-compose-readiness-ready'
        : 'trade-compose-readiness-blocked'
  ].join(' ');
  const generalErrorDuplicatesReadiness = !actionNotice && Boolean(
    generalError?.trim() && generalError.trim() === validationMessage?.trim()
  );
  useEffect(() => {
    if (!sendWhenReady || sending) {
      return;
    }
    if (privateBudgetChoiceRequired) {
      setSendWhenReady(false);
      return;
    }
    if (canSend) {
      setSendWhenReady(false);
      onSendTradeOffer();
      return;
    }
    if (!isDeferredSendValidationMessage(validationMessage)) {
      setSendWhenReady(false);
    }
  }, [canSend, onSendTradeOffer, privateBudgetChoiceRequired, sendWhenReady, sending, validationMessage]);
  const handleSendClick = () => {
    if (privateBudgetChoiceRequired) return;
    if (!canSend) {
      setSubmitAttempted(true);
      if (validationAfterInteraction && isDeferredSendValidationMessage(validationMessage)) {
        setSendWhenReady(true);
      }
      return;
    }
    setSendWhenReady(false);
    onSendTradeOffer();
  };
  const resolvePricingFieldClassName = (baseClassName: string, field: TradePricingField): string => {
    const fieldIsSource = pricingSourceFields.includes(field);
    const fieldIsDerived = pricingSourceFields.length >= 2 && !fieldIsSource;
    return [
      baseClassName,
      'trade-compose-pricing-field',
      fieldIsSource ? 'trade-compose-pricing-source' : '',
      fieldIsDerived ? 'trade-compose-pricing-derived' : ''
    ]
      .filter(Boolean)
      .join(' ');
  };
  const renderPricingFieldState = (field: TradePricingField) => {
    const fieldIsSource = pricingSourceFields.includes(field);
    const fieldIsDerived = pricingSourceFields.length >= 2 && !fieldIsSource;
    return fieldIsDerived ? (
      <span className="trade-compose-pricing-state" aria-live="polite">Calculated</span>
    ) : null;
  };
  const renderPriceReference = () =>
    displayedPriceReference && canTogglePriceDisplay ? (
      <AppTooltip text={displayedPriceReference.title}>
        <button
          type="button"
          className="p2p-carbon-price-reference"
          onClick={() => setPriceOrientation(!showReversePriceDisplay)}
          aria-pressed={showReversePriceDisplay}
        >
          {displayedPriceReference.label}
        </button>
      </AppTooltip>
    ) : displayedPriceReference ? (
      <AppTooltip text={displayedPriceReference.title}>
        <p className="p2p-carbon-price-reference">
          {displayedPriceReference.label}
        </p>
      </AppTooltip>
    ) : null;
  const priceField = showPriceInput ? (
    <div className={resolvePricingFieldClassName('trade-compose-field trade-compose-price-field', 'price')}>
      <span className="trade-compose-field-head">
        <label className="trade-compose-field-label" htmlFor={priceInputId}>{priceLabel}</label>
        {displayedPriceSummaryLabel || renderPricingFieldState('price') ? (
          <span className="trade-compose-field-tools">
            {renderPricingFieldState('price')}
            {displayedPriceSummaryLabel ? (
              <strong className="trade-compose-field-value">{displayedPriceSummaryLabel}</strong>
            ) : null}
          </span>
        ) : null}
      </span>
      <input
        id={priceInputId}
        className="trade-compose-input"
        type="text"
        inputMode="decimal"
        value={displayedPriceInput}
        aria-invalid={priceError ? 'true' : 'false'}
        aria-describedby={describedByIds(pairTokensLocked && termsHelpId, priceError && errorId('price'))}
        onChange={(event) => {
          if (showInvertedPriceDisplay && onPriceReverseInputChange) {
            onPriceReverseInputChange(event.target.value);
            return;
          }
          onPriceInputChange?.(event.target.value);
        }}
        placeholder={pricePlaceholder}
        disabled={sending}
      />
      {priceError ? <p id={errorId('price')} className="trade-compose-field-error" role="alert">{priceError}</p> : null}
    </div>
  ) : null;

  useEffect(() => {
    if (orientationIsControlled) return;
    setLocalShowReverseRate(false);
    setLocalShowReversePriceDisplay(false);
  }, [orientationIsControlled, priceReverseSummaryLabel, priceSummaryLabel, tradeRateLabel, tradeReverseRateLabel]);

  const previewInReceivePanel = pricePlacement === 'sell-side' && hasTradePreview;
  const showDockPreview = hasTradePreview && !previewInReceivePanel;
  const renderTradePreview = (className = 'trade-compose-preview') => (
    <div className={className} aria-live="polite">
      {tradePreviewLabel && !visibleTradeRateLabel ? <strong>{tradePreviewLabel}</strong> : null}
      {visibleTradeRateLabel ? (
        <AppTooltip text="Flip rate">
          <button
            type="button"
            className="trade-compose-rate-toggle"
            onClick={() => setPriceOrientation(!showReverseRate)}
            aria-label="Flip displayed trade rate"
          >
            <span>Price ratio</span>
            <strong>{visibleTradeRateLabel}</strong>
          </button>
        </AppTooltip>
      ) : showPriceRatioPreview ? (
        <div className="trade-compose-rate-toggle trade-compose-rate-toggle-static">
          <span>Price ratio</span>
          <strong>Reverse price appears after two fields.</strong>
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="trade-compose-panel" role="group" aria-label="P2P trade offer">
      {showHeader ? <div className="trade-compose-header">
        <strong>{title}</strong>
        <div className="trade-compose-header-meta">
          <span>{metaLabel}</span>
          <AppTooltip text={`Open ${escrowContractTitleLabel}`}>
            <a
              className="trade-compose-header-link"
              href={escrowContractUrl}
              target="_blank"
              rel="noreferrer"
            >
              {escrowContractLabel}
            </a>
          </AppTooltip>
        </div>
      </div> : null}

      {settingsSlot ? <div className="trade-compose-settings-slot trade-compose-settings-slot-primary">{settingsSlot}</div> : null}

      <section className="p2p-create-terms" aria-labelledby="p2p-create-terms-title">
        <header className="p2p-create-section-heading">
          <strong id="p2p-create-terms-title">Price and amounts</strong>
          <p id={termsHelpId}>Enter any two values.</p>
        </header>

      {showDirectionControl ? (
        <div className="trade-compose-direction-control">
          <span>Trade direction</span>
          <AppTabList
            label={`Buy or sell ${displayedTradeBaseSymbol}`}
            value={displayedTradeSide}
            onChange={() => onSwapSides?.()}
          >
            {(['buy', 'sell'] as const).map((side) => (
              <AppTab key={side} value={side} className={side} activeClassName="active" disabled={swapDisabled}>
                {side === 'buy' ? 'Buy' : 'Sell'} {displayedTradeBaseSymbol}
              </AppTab>
            ))}
          </AppTabList>
        </div>
      ) : null}

      {showPriceInput && pricePlacement === 'top' ? (
        <div className="trade-compose-limit-price">
          {priceField}
          {priceHelpText ? <p>{priceHelpText}</p> : null}
          {renderPriceReference()}
        </div>
      ) : null}

      <div className={pairTokensLocked ? 'trade-compose-grid trade-compose-grid-fixed-pair' : 'trade-compose-grid'}>
        <section className="trade-compose-section trade-compose-section-sell" aria-label="Asset you are sending">
          <div className="trade-compose-section-header">
            <strong>You sell</strong>
            <span className="trade-compose-section-balance">
              <span>Available: {offerBalanceSummaryLabel}</span>
              <button
                type="button"
                className="trade-compose-max"
                onClick={() => onUseMaxOfferAmount?.()}
                disabled={!canUseMaxOfferAmount || sending}
              >
                Max
              </button>
            </span>
          </div>
          {offerBalanceBreakdownLabel ? (
            <div className="trade-compose-balance-breakdown">{offerBalanceBreakdownLabel}</div>
          ) : null}
          {pairTokensLocked ? null : <label className="trade-compose-field trade-compose-asset-field">
            <span className="trade-compose-field-head">
              <span className="trade-compose-field-label">Asset</span>
            </span>
            <TradeTokenSelect
              options={offerTokenOptions}
              value={offerTokenSelection}
              onChange={(value) => {
                edited('offerAsset');
                onOfferTokenSelectionChange(value);
              }}
              excludedValues={[requestTokenSelection]}
              disabled={sending}
              invalid={showOfferAssetError}
              describedBy={showOfferAssetError ? errorId('offer-asset') : undefined}
              balanceLabel={offerBalanceSummaryLabel}
              verifyUrl={!showOfferCustomToken ? offerVerifyUrl : undefined}
            />
          </label>}
          {!pairTokensLocked && showOfferCustomToken ? (
            <>
              <label className="trade-compose-field">
                <span className="trade-compose-field-label">Contract</span>
                <input
                  className="trade-compose-input"
                  type="text"
                  value={offerCustomAddress}
                  onChange={(event) => {
                    edited('offerAsset');
                    onOfferCustomAddressChange(event.target.value);
                  }}
                  onBlur={() => markTouched('offerAsset')}
                  placeholder="Custom token contract address"
                  disabled={sending}
                  aria-invalid={showOfferAssetError ? 'true' : 'false'}
                  aria-describedby={showOfferAssetError ? errorId('offer-asset') : undefined}
                />
              </label>
              <div className="trade-compose-token-meta">
                <span>{offerCustomMetaLabel}</span>
                {offerVerifyUrl ? (
                  <AppTooltip text={explorerLabel}>
                    <a
                      className="trade-compose-icon-link"
                      href={offerVerifyUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={explorerLabel}
                    >
                      Explorer
                    </a>
                  </AppTooltip>
                ) : null}
              </div>
            </>
          ) : null}
          {showOfferAssetError ? <p id={errorId('offer-asset')} className="trade-compose-field-error">{offerAssetError}</p> : null}
          <label className={resolvePricingFieldClassName('trade-compose-field trade-compose-amount-field', 'baseAmount')}>
              <span className="trade-compose-field-head">
                <span className="trade-compose-field-label">{offerAmountLabel}</span>
              <span className="trade-compose-field-tools">
                {renderPricingFieldState('baseAmount')}
                <strong className="trade-compose-field-value">{offerAmountSummaryLabel}</strong>
              </span>
            </span>
            <div className={pairTokensLocked ? 'trade-compose-amount-input-shell' : undefined}>
              <input
                className="trade-compose-input"
                type="text"
                inputMode="decimal"
                value={offerAmountInput}
                aria-label={`${offerAmountLabel} ${selectedOfferDisplay.symbol}`}
                aria-describedby={describedByIds(pairTokensLocked && termsHelpId, showOfferAmountError && errorId('offer-amount'))}
                onChange={(event) => {
                  edited('offerAmount');
                  onOfferAmountInputChange(event.target.value);
                }}
                onBlur={() => markTouched('offerAmount')}
                placeholder={offerAmountPlaceholder}
                disabled={sending}
                aria-invalid={showOfferAmountError ? 'true' : 'false'}
              />
              {pairTokensLocked ? <span className="trade-compose-fixed-token"><strong>{selectedOfferDisplay.symbol}</strong>{shownKindLabel(selectedOfferDisplay.kindLabel) ? <small>{selectedOfferDisplay.kindLabel}</small> : null}</span> : null}
            </div>
          </label>
          {showOfferAmountError ? <p id={errorId('offer-amount')} className="trade-compose-field-error">{offerAmountError}</p> : null}
          {pricePlacement === 'sell-side' ? (
            <div className="trade-compose-inline-price">
              {priceField}
              <p>{priceHelpText}</p>
              {renderPriceReference()}
            </div>
          ) : null}
        </section>

        {pairTokensLocked || showDirectionControl ? null : <AppTooltip text="Swap trade sides"><button
          type="button"
          className="trade-compose-swap-indicator"
          onClick={() => onSwapSides?.()}
          disabled={swapDisabled}
          aria-label="Swap sell and buy sides"
        >
          <TradeSwapIcon />
        </button></AppTooltip>}

        <section className="trade-compose-section trade-compose-section-buy" aria-label="Asset you buy">
          <div className="trade-compose-section-header">
            <strong>You buy</strong>
            <span>Available: {requestBalanceSummaryLabel}</span>
          </div>
          {requestBalanceBreakdownLabel ? (
            <div className="trade-compose-balance-breakdown">{requestBalanceBreakdownLabel}</div>
          ) : null}
          {pairTokensLocked ? null : <label className="trade-compose-field trade-compose-asset-field">
            <span className="trade-compose-field-head">
              <span className="trade-compose-field-label">Asset</span>
            </span>
            <TradeTokenSelect
              options={requestTokenOptions}
              value={requestTokenSelection}
              onChange={(value) => {
                edited('requestAsset');
                onRequestTokenSelectionChange(value);
              }}
              excludedValues={[offerTokenSelection]}
              disabled={sending}
              invalid={showRequestAssetError}
              describedBy={showRequestAssetError ? errorId('request-asset') : undefined}
              balanceLabel={requestBalanceSummaryLabel}
              verifyUrl={!showRequestCustomToken ? requestVerifyUrl : undefined}
            />
          </label>}
          {!pairTokensLocked && showRequestCustomToken ? (
            <>
              <label className="trade-compose-field">
                <span className="trade-compose-field-label">Contract</span>
                <input
                  className="trade-compose-input"
                  type="text"
                  value={requestCustomAddress}
                  onChange={(event) => {
                    edited('requestAsset');
                    onRequestCustomAddressChange(event.target.value);
                  }}
                  onBlur={() => markTouched('requestAsset')}
                  placeholder="Custom token contract address"
                  disabled={sending}
                  aria-invalid={showRequestAssetError ? 'true' : 'false'}
                  aria-describedby={showRequestAssetError ? errorId('request-asset') : undefined}
                />
              </label>
              <div className="trade-compose-token-meta">
                <span>{requestCustomMetaLabel}</span>
                {requestVerifyUrl ? (
                  <AppTooltip text={explorerLabel}>
                    <a
                      className="trade-compose-icon-link"
                      href={requestVerifyUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={explorerLabel}
                    >
                      Explorer
                    </a>
                  </AppTooltip>
                ) : null}
              </div>
            </>
          ) : null}
          {showRequestAssetError ? <p id={errorId('request-asset')} className="trade-compose-field-error">{requestAssetError}</p> : null}
          <label className={resolvePricingFieldClassName('trade-compose-field trade-compose-amount-field', 'quoteAmount')}>
            <span className="trade-compose-field-head">
              <span className="trade-compose-field-label">{requestAmountLabel}</span>
              <span className="trade-compose-field-tools">
                {renderPricingFieldState('quoteAmount')}
                <strong className="trade-compose-field-value">{requestAmountSummaryLabel}</strong>
              </span>
            </span>
            <div className={pairTokensLocked ? 'trade-compose-amount-input-shell' : undefined}>
              <input
                className="trade-compose-input"
                type="text"
                inputMode="decimal"
                value={requestAmountInput}
                aria-label={`${requestAmountLabel} ${selectedRequestDisplay.symbol}`}
                aria-describedby={describedByIds(pairTokensLocked && termsHelpId, showRequestAmountError && errorId('request-amount'))}
                onChange={(event) => {
                  edited('requestAmount');
                  onRequestAmountInputChange(event.target.value);
                }}
                onBlur={() => markTouched('requestAmount')}
                placeholder={requestAmountPlaceholder}
                disabled={sending}
                aria-invalid={showRequestAmountError ? 'true' : 'false'}
              />
              {pairTokensLocked ? <span className="trade-compose-fixed-token"><strong>{selectedRequestDisplay.symbol}</strong>{shownKindLabel(selectedRequestDisplay.kindLabel) ? <small>{selectedRequestDisplay.kindLabel}</small> : null}</span> : null}
            </div>
          </label>
          {showRequestAmountError ? <p id={errorId('request-amount')} className="trade-compose-field-error">{requestAmountError}</p> : null}
          {previewInReceivePanel ? renderTradePreview('trade-compose-preview trade-compose-inline-preview') : null}
        </section>
      </div>
      </section>

      <details className="trade-compose-advanced-options">
        <summary>
          <SlidersHorizontal size={15} aria-hidden="true" />
          <span>Advanced options</span>
          <small>
            {showHiddenLiquidityToggle || privateTokenAmounts ? privateLiquidityStateLabel : 'Visible amounts'} ·{' '}
            {expiresNever ? 'Permanent' : `${expiresHoursInput || '—'}h`}
          </small>
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <div className="trade-compose-advanced-body">
          {showHiddenLiquidityToggle || privateTokenAmounts ? (
            <div className={privateLiquidityPanelClassName}>
              <div className="trade-compose-privacy-copy">
                <span>Order privacy</span>
                <strong>{privateLiquidityStateLabel}</strong>
              </div>
              <p className="trade-compose-privacy-help">{privateLiquidityHelpText}</p>
              {showHiddenLiquidityToggle && (!privateTokenAmounts || canHidePrivateLiquidity && !hidePrivateLiquidity) ? <div className="trade-compose-privacy-toggle" role="group" aria-label="Trade budget">
                <AppTooltip text={canHidePrivateLiquidity ? (tradeVisibility === 'public' ? 'Publish only the ratio; keep amounts and fills private' : 'Keep the trade budget private') : hiddenLiquidityUnavailableMessage}>
                  <button
                    type="button"
                    className={hidePrivateLiquidity ? 'active' : undefined}
                    onClick={() => onHidePrivateLiquidityChange?.(true)}
                    aria-pressed={hidePrivateLiquidity}
                    disabled={sending || (!canHidePrivateLiquidity && !hidePrivateLiquidity)}
                  >
                    Hide budget
                  </button>
                </AppTooltip>
                {!privateTokenAmounts ? <button
                  type="button"
                  className={!hidePrivateLiquidity ? 'active' : undefined}
                  onClick={() => onHidePrivateLiquidityChange?.(false)}
                  aria-pressed={!hidePrivateLiquidity}
                  disabled={sending || privateTokenAmounts || canHidePrivateLiquidity}
                >
                  Visible amounts
                </button> : null}
              </div> : null}
            </div>
          ) : null}
          <div className="trade-compose-advanced-settings">
            <div className="trade-compose-fee-row trade-compose-fee-row-inline">
              <div className="trade-compose-fee-copy">
                <span className="trade-compose-field-label">Offer fee</span>
                <strong className="trade-compose-fee-value">{compactFeeSummaryLabel || feeSummaryLabel}</strong>
                <span className="trade-compose-fee-note">{FEE_VARIANCE_NOTE}</span>
              </div>
              <div className="trade-compose-fee-segmented" role="group" aria-label="Trade fee">
                <button
                  type="button"
                  className={feeMode === 'coti' ? 'trade-compose-fee-toggle active' : 'trade-compose-fee-toggle'}
                  onClick={() => onFeeModeChange('coti')}
                  disabled={sending}
                  aria-pressed={feeMode === 'coti'}
                >
                  COTI
                </button>
              </div>
              {feeError ? <p className="trade-compose-field-error trade-compose-fee-error">{feeError}</p> : null}
            </div>
            <div className="trade-compose-expiry" role="group" aria-label="Trade expiration">
              <label htmlFor="trade-compose-expiry-hours">Duration</label>
              <div
                className={
                  onExpiresNeverChange
                    ? 'trade-compose-expiry-controls'
                    : 'trade-compose-expiry-controls trade-compose-expiry-controls-single'
                }
              >
                <input
                  id="trade-compose-expiry-hours"
                  className="trade-compose-input"
                  type="text"
                  inputMode="numeric"
                  value={expiresNever ? '' : expiresHoursInput}
                  onChange={(event) => {
                    edited('expiry');
                    onExpiresHoursInputChange(event.target.value);
                  }}
                  onBlur={() => markTouched('expiry')}
                  placeholder={expiresNever ? 'Open' : 'Hours'}
                  disabled={sending || expiresNever}
                  aria-invalid={showExpiryError ? 'true' : 'false'}
                  aria-describedby={showExpiryError ? errorId('expiry') : undefined}
                  aria-label="Expiry in hours"
                />
                {onExpiresNeverChange ? (
                  <button
                    type="button"
                    className={
                      expiresNever
                        ? 'trade-compose-expiry-toggle trade-compose-expiry-never active'
                        : 'trade-compose-expiry-toggle trade-compose-expiry-never'
                    }
                    onClick={() => {
                      markTouched('expiry');
                      onExpiresNeverChange(!expiresNever);
                    }}
                    disabled={sending}
                    aria-pressed={expiresNever}
                  >
                    Permanent
                  </button>
                ) : null}
              </div>
            </div>
          </div>
          <div className="trade-compose-warning" role="note">
            <p>
              <strong>Before signing:</strong> Verify token contracts, amounts, price, and expiry. Escrow settles the
              approved terms; it does not verify counterparty reputation.
            </p>
          </div>
        </div>
      </details>

      <div className="trade-compose-quote-dock">
        {showPriceInput && pricePlacement === 'bottom' ? (
          <div className="trade-compose-pricing-row">
            {priceField}
            {priceHelpText ? <p>{priceHelpText}</p> : null}
            {renderPriceReference()}
          </div>
        ) : null}

        <div className={showDockPreview ? 'trade-compose-bottom' : 'trade-compose-bottom trade-compose-bottom-compact'}>
          {showDockPreview ? renderTradePreview() : null}

          <div className="trade-compose-footer">
            <div className="trade-compose-submit-context" aria-label="Offer summary">
              <span>Offer fee <strong>{compactFeeSummaryLabel || feeSummaryLabel}</strong> · Network gas is separate</span>
              <span>Duration <strong>{expiresNever ? 'Permanent' : `${expiresHoursInput || '—'}h`}</strong></span>
            </div>
            {holdRow}
            <div className="trade-compose-action-stack">
              {actionNotice ? (
                <div className="trade-compose-action-notice-slot">{actionNotice}</div>
              ) : (
                <p className={sendReadinessClassName} role="status">
                  {sendWhenReady && !canSend && !sending ? 'Will create when ready' : sendReadinessLabel}
                </p>
              )}
              <AppTooltip text={validationMessage || sendTitle}>
                <button
                  type="button"
                  className={sendButtonClassName}
                  onClick={handleSendClick}
                  disabled={sendButtonDisabled}
                  aria-disabled={sendButtonDisabled}
                >
                  {sending ? sendingLabel : sendLabel}
                </button>
              </AppTooltip>
            </div>
          </div>
        </div>
      </div>
      {showExpiryError ? <p id={errorId('expiry')} className="trade-compose-field-error">{expiryError}</p> : null}

      {generalError && !generalErrorDuplicatesReadiness ? <p className="trade-compose-validation">{generalError}</p> : null}
    </div>
  );
}
