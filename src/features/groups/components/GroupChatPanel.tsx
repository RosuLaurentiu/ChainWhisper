import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useMemo, useRef, type KeyboardEvent, type MutableRefObject, type ReactNode, type Ref } from 'react';
import GroupChatCompose from './GroupChatCompose';
import ChatImage from '../../../shared/components/chat/ChatImage';
import MessageActions from '../../../shared/components/chat/MessageActions';
import MessageTextWithLinks from '../../../shared/components/chat/MessageTextWithLinks';
import type { ImageAttachmentPreviewState } from '../../../lib/imageAttachmentPreview';
import { closeDetailsOnEscape } from '../../../shared/components/a11y';
import { parseImageTag } from '../../../lib/imagePull';
import { getChatSendHoldReason, type ChatWalletRecovery as WalletRecovery } from '../../../lib/chatSubmittedTransaction';
import ChatWalletRecovery from '../../../shared/components/chat/ChatWalletRecovery';
import useVirtualizedPrependScrollAnchor from '../../../shared/hooks/useVirtualizedPrependScrollAnchor';
import {
  getMessageDisplayText,
  isWalletAddress,
  shortenAddress,
  type ChatMessage,
  type GroupSummary,
  type TipTokenSelection
} from '../../../lib/appShared';
import { AppTooltip } from '../../../shared/ui/AppTooltip';
import { formatMessageDay, formatMessageTime, isSameMessageDay } from '../../../lib/messageTime';

type MessageReactionSummary = {
  emoji: string;
  count: number;
  reactedByMe: boolean;
};

export const getGroupReplyActionPolicy = ({
  archived = false,
  membershipEnded = false,
  groupChatV2RepliesEnabled,
  message,
  walletPromptSensitiveActionsDisabled,
  walletPromptSensitiveActionsTitle
}: Readonly<{
  archived?: boolean;
  membershipEnded?: boolean;
  groupChatV2RepliesEnabled: boolean;
  message: ChatMessage;
  walletPromptSensitiveActionsDisabled: boolean;
  walletPromptSensitiveActionsTitle: string;
}>): Readonly<{ disabled: boolean; title: string }> => {
  if (membershipEnded) return { disabled: true, title: 'Membership ended. New messages are disabled.' };
  if (archived) return { disabled: true, title: 'Archived groups cannot receive new messages.' };
  if (!walletPromptSensitiveActionsDisabled) return { disabled: false, title: 'Reply' };
  if (!groupChatV2RepliesEnabled) {
    return { disabled: true, title: walletPromptSensitiveActionsTitle };
  }
  if (!message.groupV2) {
    return {
      disabled: true,
      title: 'Group Chat V2 replies can target only authenticated new-protocol messages.'
    };
  }
  return { disabled: false, title: 'Reply' };
};

type GroupParticipantSummary = {
  key: string;
  address: string;
  name?: string;
  shortAddress: string;
  isSelf: boolean;
  isAdmin: boolean;
};

type GroupChatPanelProps = {
  activeGroupId: number;
  activeGroupMeta: GroupSummary | null;
  isActiveGroupAdmin: boolean;
  activeGroupMemberCount: number;
  activeGroupParticipants: GroupParticipantSummary[];
  lastCopiedKey: string | null;
  onCopyWithFeedback: (value: string, feedbackKey: string) => Promise<void>;
  processingGroupAction: boolean;
  onRemoveMember: (address: string) => Promise<void>;
  onTransferAdmin: (address: string) => Promise<void>;
  adminTransferEnabled: boolean;
  desktopJoinCodeList?: ReactNode;
  desktopInviteMenu: ReactNode;
  mobileInviteTools: ReactNode;
  desktopGroupActions: ReactNode;
  mobileGroupActions: ReactNode;
  isMobileNav: boolean;
  mobileGroupOptionsOpen: boolean;
  onToggleMobileGroupOptions: () => void;
  chatMessagesRef: Ref<HTMLDivElement>;
  activeGroupMessages: ChatMessage[];
  messageLoadPhase: 'initial' | 'history' | null;
  historyUnavailable?: boolean;
  hasOlderHistory?: boolean;
  loadingOlderHistory?: boolean;
  onLoadOlderHistory?: () => void;
  groupEpochSyncRequired: boolean;
  groupEpochSyncPending: boolean;
  onSynchronizeGroupEpoch: () => void;
  isReactionOnlyMessage: (message: ChatMessage) => boolean;
  getReactionsForMessage: (message: ChatMessage) => MessageReactionSummary[];
  reactionPickerMessageId: string | null;
  onToggleReactionPicker: (messageId: string) => void;
  sendingReaction: boolean;
  onSendReaction: (targetMessage: ChatMessage, emojiInput: string) => Promise<void>;
  walletPromptSensitiveActionsDisabled: boolean;
  walletPromptSensitiveActionsTitle: string;
  chatReactionsV1Enabled: boolean;
  groupChatV2RepliesEnabled: boolean;
  replyingToMessage: ChatMessage | null;
  onReplyToMessage: (message: ChatMessage) => void;
  highlightedMessageId: string | null;
  messageElementRefs: MutableRefObject<Record<string, HTMLDivElement | null>>;
  onJumpToReferencedMessage: (
    replyToMessageId?: string,
    replyToMessageAnchor?: string,
    replyToText?: string,
    replyToTxHash?: string,
    replyToBlockNumber?: number,
    replyToLogIndex?: number
  ) => void;
  getReplyReferenceFallbackLabel: (message: ChatMessage) => string;
  walletAddress: string;
  findContactNameForWalletAddress: (address?: string) => string | undefined;
  replyingPreviewText: string;
  onCancelReply: () => void;
  tipComposerOpen: boolean;
  onToggleTipComposer: () => void;
  tipping: boolean;
  tipTokenSelection: TipTokenSelection;
  onTipTokenSelectionChange: (selection: TipTokenSelection) => void;
  rewardTokenSymbol: string;
  privateRewardTokenSymbol: string;
  tipAmountInput: string;
  onTipAmountInputChange: (value: string) => void;
  activeTipTokenSymbol: string;
  tipAmountWeiFromInput: bigint;
  canSendGroupTipFromComposer: boolean;
  tipAmountExceedsBalance: boolean;
  tipAmountSummaryLabel: string;
  tipBalanceSummaryLabel: string;
  onSendTip: () => void;
  groupTipRecipientAddress: string;
  onGroupTipRecipientChange: (address: string) => void;
  activeGroupTipRecipients: GroupParticipantSummary[];
  selectedGroupTipRecipient: GroupParticipantSummary | null;
  sendingGroupMessage: boolean;
  composerRef: Ref<HTMLDivElement>;
  onSendImage: (file: File) => void;
  uploadingImage: boolean;
  imageAttachmentStatus?: ImageAttachmentPreviewState | null;
  imageAttachDisabled: boolean;
  imageAttachTitle: string;
  onDismissImageAttachmentStatus: () => void;
  onSendMessage: () => void;
  walletRecovery?: WalletRecovery;
  maxMessageLength: number;
  onMessageInputChange: (value: string) => void;
  promptEstimate?: Readonly<{ tone: 'ok' | 'warning'; label: string }> | null;
  onOpenInternalAppLink: (href: string) => void;
};

export default function GroupChatPanel({
  activeGroupId,
  activeGroupMeta,
  isActiveGroupAdmin,
  activeGroupMemberCount,
  activeGroupParticipants,
  lastCopiedKey,
  onCopyWithFeedback,
  processingGroupAction,
  onRemoveMember,
  onTransferAdmin,
  adminTransferEnabled,
  desktopJoinCodeList,
  desktopInviteMenu,
  mobileInviteTools,
  desktopGroupActions,
  mobileGroupActions,
  isMobileNav,
  mobileGroupOptionsOpen,
  onToggleMobileGroupOptions,
  chatMessagesRef,
  activeGroupMessages,
  messageLoadPhase,
  historyUnavailable = false,
  hasOlderHistory = false,
  loadingOlderHistory = false,
  onLoadOlderHistory,
  groupEpochSyncRequired,
  groupEpochSyncPending,
  onSynchronizeGroupEpoch,
  isReactionOnlyMessage,
  getReactionsForMessage,
  reactionPickerMessageId,
  onToggleReactionPicker,
  sendingReaction,
  onSendReaction,
  walletPromptSensitiveActionsDisabled,
  walletPromptSensitiveActionsTitle,
  chatReactionsV1Enabled,
  groupChatV2RepliesEnabled,
  replyingToMessage,
  onReplyToMessage,
  highlightedMessageId,
  messageElementRefs,
  onJumpToReferencedMessage,
  getReplyReferenceFallbackLabel,
  walletAddress,
  findContactNameForWalletAddress,
  replyingPreviewText,
  onCancelReply,
  tipComposerOpen,
  onToggleTipComposer,
  tipping,
  tipTokenSelection,
  onTipTokenSelectionChange,
  rewardTokenSymbol,
  privateRewardTokenSymbol,
  tipAmountInput,
  onTipAmountInputChange,
  activeTipTokenSymbol,
  tipAmountWeiFromInput,
  canSendGroupTipFromComposer,
  tipAmountExceedsBalance,
  tipAmountSummaryLabel,
  tipBalanceSummaryLabel,
  onSendTip,
  groupTipRecipientAddress,
  onGroupTipRecipientChange,
  activeGroupTipRecipients,
  selectedGroupTipRecipient,
  sendingGroupMessage,
  composerRef,
  onSendImage,
  uploadingImage,
  imageAttachmentStatus,
  imageAttachDisabled,
  imageAttachTitle,
  onDismissImageAttachmentStatus,
  onSendMessage,
  walletRecovery,
  maxMessageLength,
  onMessageInputChange,
  promptEstimate,
  onOpenInternalAppLink
}: GroupChatPanelProps) {
  const archived = activeGroupMeta?.archived === true;
  const membershipEnded = activeGroupMeta?.membershipEnded === true;
  const canUseMemberTools = !archived && !membershipEnded;
  const chatMessagesNodeRef = useRef<HTMLDivElement | null>(null);
  const mobileGroupToolsButtonRef = useRef<HTMLButtonElement | null>(null);
  const setChatMessagesNode = useCallback(
    (node: HTMLDivElement | null) => {
      chatMessagesNodeRef.current = node;
      if (typeof chatMessagesRef === 'function') {
        chatMessagesRef(node);
        return;
      }
      if (chatMessagesRef && 'current' in chatMessagesRef) {
        (chatMessagesRef as MutableRefObject<HTMLDivElement | null>).current = node;
      }
    },
    [chatMessagesRef]
  );
  const renderableMessages = useMemo(
    () => activeGroupMessages.filter((message) => !isReactionOnlyMessage(message)),
    [activeGroupMessages, isReactionOnlyMessage]
  );
  const sendHoldReason = useMemo(() => getChatSendHoldReason(activeGroupMessages), [activeGroupMessages]);
  const showInitialMessageSkeleton =
    !groupEpochSyncRequired && messageLoadPhase !== null && renderableMessages.length === 0;
  const showHistorySyncIndicator = messageLoadPhase !== null && renderableMessages.length > 0;
  const messageLoadLabel = messageLoadPhase === 'initial' ? 'Catching up' : 'Loading older messages';
  const messageLoadAriaLabel =
    messageLoadPhase === 'initial' ? 'Catching up group messages' : 'Loading older group messages';
  const messageVirtualizer = useVirtualizer({
    count: renderableMessages.length,
    getScrollElement: () => chatMessagesNodeRef.current,
    estimateSize: () => 112,
    overscan: 12,
    getItemKey: (index) => renderableMessages[index]?.id ?? index
  });
  const messageVirtualizerTotalSize = messageVirtualizer.getTotalSize();
  useVirtualizedPrependScrollAnchor({
    messages: renderableMessages,
    scrollElementRef: chatMessagesNodeRef,
    threadKey: `group:${activeGroupId}`,
    totalSize: messageVirtualizerTotalSize
  });
  const closeMobileGroupOptions = useCallback(() => {
    if (!mobileGroupOptionsOpen) {
      return;
    }

    onToggleMobileGroupOptions();
    window.requestAnimationFrame(() => mobileGroupToolsButtonRef.current?.focus());
  }, [mobileGroupOptionsOpen, onToggleMobileGroupOptions]);
  const handleMobileGroupOptionsKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'Escape') {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      closeMobileGroupOptions();
    },
    [closeMobileGroupOptions]
  );

  return (
    <div className="chat-shell">
      <div className="chat-header chat-header-group">
        <div className="group-header-meta">
          <div className="group-title-stack">
            <strong>{(activeGroupMeta?.title ? activeGroupMeta.title : `Group ${activeGroupId}`) + ` (#${activeGroupId})`}</strong>
            <span className="group-title-badges">
              <span className="group-title-badge">{activeGroupMeta?.isPrivate ? 'Private' : 'Public'}</span>
              <span className={!membershipEnded && isActiveGroupAdmin ? 'group-title-badge admin' : 'group-title-badge'}>
                {membershipEnded ? 'Membership ended' : isActiveGroupAdmin ? 'Admin' : 'Member'}
              </span>
            </span>
          </div>
          {!membershipEnded ? <div className="group-meta-dropdowns">
            <details className="group-members-dropdown" onKeyDown={closeDetailsOnEscape}>
              <summary>
                Members {activeGroupMemberCount}
              </summary>
              <ul className="group-members-list">
                {activeGroupParticipants.length > 0 ? (
                  activeGroupParticipants.map((participant) => {
                    const participantCopyKey = `group-member:${participant.address.toLowerCase()}`;
                    const isParticipantCopied = lastCopiedKey === participantCopyKey;

                    return (
                      <li key={participant.key}>
                        <div className="group-member-row">
                          <AppTooltip text={isParticipantCopied ? 'Copied' : `Copy ${participant.address}`}>
                            <button
                              type="button"
                              className={isParticipantCopied ? 'group-member-copy copied' : 'group-member-copy'}
                              onClick={(event) => {
                                onCopyWithFeedback(participant.address, participantCopyKey).catch(() => {});
                                const detailsElement = event.currentTarget.closest('details');
                                if (detailsElement instanceof HTMLDetailsElement) {
                                  detailsElement.open = false;
                                }
                              }}
                            >
                              <span className="group-member-name">
                                {participant.name ?? participant.shortAddress}
                                {participant.isSelf ? <span className="group-member-badge">You</span> : null}
                                {participant.isAdmin ? <span className="group-member-badge">Admin</span> : null}
                              </span>
                              <span className="group-member-address">
                                {isParticipantCopied ? 'Copied' : participant.shortAddress}
                              </span>
                            </button>
                          </AppTooltip>
                          {canUseMemberTools && isActiveGroupAdmin && !participant.isSelf ? (
                            <>
                              {adminTransferEnabled ? (
                                <AppTooltip text={`Transfer administration to ${participant.address}`}>
                                  <button
                                    type="button"
                                    className="group-member-remove"
                                    onClick={() => {
                                      onTransferAdmin(participant.address).catch(() => {});
                                    }}
                                    disabled={processingGroupAction}
                                  >
                                    Make admin
                                  </button>
                                </AppTooltip>
                              ) : null}
                              <AppTooltip text={`Remove ${participant.address}`}>
                                <button
                                  type="button"
                                  className="group-member-remove"
                                  onClick={() => {
                                    onRemoveMember(participant.address).catch(() => {});
                                  }}
                                  disabled={processingGroupAction}
                                >
                                  Remove
                                </button>
                              </AppTooltip>
                            </>
                          ) : null}
                        </div>
                      </li>
                    );
                  })
                ) : (
                  <li className="group-members-empty">{activeGroupMeta?.membersLoaded === false ? 'Loading members…' : 'No members loaded yet.'}</li>
                )}
              </ul>
            </details>
          </div> : null}
        </div>
        <div className="group-header-controls">
          {isMobileNav ? (
            <>
              {canUseMemberTools ? <button
                ref={mobileGroupToolsButtonRef}
                type="button"
                className={
                  mobileGroupOptionsOpen
                    ? 'contact active group-mobile-tools-toggle'
                    : 'contact group-mobile-tools-toggle'
                }
                aria-expanded={mobileGroupOptionsOpen}
                aria-controls="group-mobile-tools-panel"
                onClick={onToggleMobileGroupOptions}
              >
                {mobileGroupOptionsOpen ? 'Hide tools' : 'Group tools'}
              </button> : null}
            </>
          ) : (
            <>
              {canUseMemberTools ? desktopInviteMenu : null}
              {canUseMemberTools ? desktopJoinCodeList : null}
            </>
          )}
        </div>
        {canUseMemberTools && isMobileNav && mobileGroupOptionsOpen ? (
          <div
            id="group-mobile-tools-panel"
            className="group-mobile-options-panel"
            role="dialog"
            aria-label="Group tools"
            onKeyDown={handleMobileGroupOptionsKeyDown}
          >
            <div className="group-mobile-section">
              <div className="group-mobile-section-header">
                <span className="group-mobile-section-title">Invite tools</span>
                <span className="group-mobile-section-subtitle">Members and join codes</span>
              </div>
              {mobileInviteTools}
            </div>

            <div className="group-mobile-section group-mobile-section-actions">
              <div className="group-mobile-section-header">
                <span className="group-mobile-section-title">Group actions</span>
                <span className="group-mobile-section-subtitle">
                  {isActiveGroupAdmin
                    ? activeGroupMeta?.isPrivate
                      ? 'Private label, leave, or close group'
                      : 'Rename, leave, or close group'
                    : 'Leave group'}
                </span>
              </div>
              <div className="group-mobile-options-actions group-mobile-options-actions-secondary">
                {mobileGroupActions}
              </div>
            </div>
          </div>
        ) : canUseMemberTools && !isMobileNav ? (
          <div className="group-header-actions">{desktopGroupActions}</div>
        ) : null}
      </div>

      <div className="chat-messages" ref={setChatMessagesNode}>
        {membershipEnded ? (
          <div className="chat-empty-state" role="status">
            <strong>Membership ended</strong>
            <p>Only messages from your membership periods are available. New messages, replies, and reactions are disabled.</p>
          </div>
        ) : null}
        {archived ? (
          <div className="chat-empty-state" role="status">
            <strong>Archived</strong>
            <p>New messages are disabled. Existing messages and authorized history remain available.</p>
          </div>
        ) : null}
        {hasOlderHistory && onLoadOlderHistory ? (
          <div className="chat-empty-actions">
            <button type="button" onClick={onLoadOlderHistory}
              disabled={loadingOlderHistory || messageLoadPhase !== null || groupEpochSyncRequired}>
              {loadingOlderHistory ? 'Loading older messages...' : 'Load older messages'}
            </button>
          </div>
        ) : null}
        {groupEpochSyncRequired ? (
          <div className="chat-empty-state" role="alert" aria-live="polite">
            <strong>Sync this group’s privacy key</strong>
            <p>
              {membershipEnded
                ? 'One wallet transaction synchronizes an authorized history key so this wallet can load past messages.'
                : 'The group membership changed. One wallet transaction lets this wallet decrypt the new epoch and load its finalized messages.'}
            </p>
            <div className="chat-empty-actions">
              <button
                type="button"
                onClick={onSynchronizeGroupEpoch}
                disabled={groupEpochSyncPending}
              >
                {groupEpochSyncPending ? 'Synchronizing...' : 'Sync group privacy'}
              </button>
            </div>
          </div>
        ) : null}
        {showHistorySyncIndicator ? (
          <div className="group-message-sync-indicator" role="status" aria-live="polite">
            <span className="inline-spinner" aria-hidden="true" />
            <span>{messageLoadLabel}</span>
          </div>
        ) : null}
        {historyUnavailable ? (
          <div className="chat-empty-state" role="status" aria-live="polite">
            <strong>Group history unavailable</strong>
            <p>The message list is incomplete. Try again later.</p>
          </div>
        ) : null}
        {showInitialMessageSkeleton ? (
          <div className="group-message-skeleton-list" role="status" aria-live="polite" aria-label={messageLoadAriaLabel}>
            {[0, 1, 2, 3, 4].map((index) => (
              <div
                key={`group-message-skeleton-${index}`}
                className={index % 3 === 1 ? 'group-message-skeleton-row outgoing' : 'group-message-skeleton-row incoming'}
              >
                <div className="group-message-skeleton-bubble">
                  <span />
                  <span />
                </div>
              </div>
            ))}
          </div>
        ) : renderableMessages.length === 0 && !groupEpochSyncRequired && !historyUnavailable ? (
          <div className="chat-empty-state" role="status" aria-live="polite">
            <strong>{hasOlderHistory ? 'No messages in this page' : membershipEnded ? 'No messages from your membership periods' : 'No group messages yet'}</strong>
            <p>{hasOlderHistory ? 'Older group history remains available.'
              : membershipEnded ? 'This wallet has no readable messages in the loaded history.'
                : 'Send the first message, or select Refresh if recent messages are still missing.'}</p>
          </div>
        ) : (
          <div
            className="virtual-message-list"
            style={{ height: `${messageVirtualizerTotalSize}px` }}
          >
            {messageVirtualizer.getVirtualItems().map((virtualItem) => {
            const message = renderableMessages[virtualItem.index];
            if (!message) return null;

            const isGroupSystemMessage = Boolean(message.isSystem);

            const messageDisplayText = getMessageDisplayText(message.text, message.direction);
            const parsedImageTag = parseImageTag(message.text);
            const messageReactions = getReactionsForMessage(message);
            const reactedEmojiSet = new Set(
              messageReactions.filter((reaction) => reaction.reactedByMe).map((reaction) => reaction.emoji)
            );
            const groupChatV2Finalizing = message.groupV2?.finality === 'confirmed';
            const deliveryLabel =
              message.deliveryState === 'pending'
                ? 'Sending...'
                : message.deliveryState === 'submitted'
                  ? 'Submitted · waiting for COTI confirmation'
                  : message.deliveryState === 'sent'
                    ? groupChatV2Finalizing
                      ? 'Sent · finalizing (about 25s)'
                      : 'Sent'
                    : message.deliveryState === 'failed'
                      ? 'Failed'
                      : '';
            const normalizedSender = message.senderAddress?.trim().toLowerCase() ?? '';
            const isSelfSender =
              normalizedSender.length > 0 &&
              walletAddress.length > 0 &&
              normalizedSender === walletAddress.trim().toLowerCase();
            const canCopySenderAddress = Boolean(message.senderAddress && isWalletAddress(message.senderAddress));
            const senderCopyKey = `message-sender:${message.id}`;
            const isSenderCopied = lastCopiedKey === senderCopyKey;
            const senderLabel = isSelfSender
              ? 'You'
              : findContactNameForWalletAddress(message.senderAddress) ??
                (message.senderAddress && isWalletAddress(message.senderAddress)
                  ? shortenAddress(message.senderAddress)
                  : 'Member');
            const canReplyToGroupMessage = !isGroupSystemMessage;
            const chatReactionV1Allowed = chatReactionsV1Enabled &&
              Boolean(message.groupV2);
            const replyAction = getGroupReplyActionPolicy({
              archived,
              membershipEnded,
              groupChatV2RepliesEnabled,
              message,
              walletPromptSensitiveActionsDisabled,
              walletPromptSensitiveActionsTitle
            });
            const previousMessage = virtualItem.index > 0 ? renderableMessages[virtualItem.index - 1] : undefined;
            const messageDayLabel = formatMessageDay(message.timestamp);
            const showDayLine = Boolean(messageDayLabel) && (!previousMessage || !isSameMessageDay(previousMessage.timestamp, message.timestamp));
            const messageRowClassName = isGroupSystemMessage
              ? 'message-row system'
              : message.direction === 'outgoing'
                ? 'message-row outgoing'
                : 'message-row incoming';
            const messageBubbleClassName = [
              isGroupSystemMessage ? 'message-bubble system' : 'message-bubble',
              highlightedMessageId === message.id
                ? 'highlighted'
                : canReplyToGroupMessage && replyingToMessage?.id === message.id
                  ? 'replying'
                  : ''
            ]
              .filter((className) => className.length > 0)
              .join(' ');

            return (
              <div
                key={message.id}
                ref={(node) => {
                  if (node) {
                    messageVirtualizer.measureElement(node);
                  }
                  messageElementRefs.current[message.id] = node;
                }}
                data-index={virtualItem.index}
                className={messageRowClassName}
                style={{ transform: `translateY(${virtualItem.start}px)` }}
              >
                {showDayLine ? (
                  <div className="message-day" role="separator" aria-label={messageDayLabel}>
                    <span>{messageDayLabel}</span>
                  </div>
                ) : null}
                <div
                  className={messageBubbleClassName}
                >
                  {canReplyToGroupMessage ? (
                    <MessageActions
                      message={message}
                      pickerOpen={
                        !membershipEnded && (!walletPromptSensitiveActionsDisabled || chatReactionV1Allowed) &&
                        reactionPickerMessageId === message.id
                      }
                      reactedEmojiSet={reactedEmojiSet}
                      sendingReaction={sendingReaction}
                      reactionDisabled={
                        membershipEnded || !message.txHash || sendingReaction ||
                        (walletPromptSensitiveActionsDisabled && !chatReactionV1Allowed)
                      }
                      reactionTitle={
                        membershipEnded ? 'Membership ended. Reactions are disabled.' : walletPromptSensitiveActionsDisabled && !chatReactionV1Allowed
                          ? walletPromptSensitiveActionsTitle
                          : chatReactionV1Allowed
                            ? 'React publicly on-chain · 1 wallet transaction'
                            : 'React'
                      }
                      reactionDisclosure={
                        chatReactionV1Allowed
                          ? 'Emoji reactions are public on-chain and need one wallet transaction.'
                          : undefined
                      }
                      replyDisabled={replyAction.disabled}
                      replyTitle={replyAction.title}
                      onToggleReactionPicker={onToggleReactionPicker}
                      onSendReaction={onSendReaction}
                      onReplyToMessage={onReplyToMessage}
                    />
                  ) : null}
                  {message.direction === 'incoming' && !isGroupSystemMessage ? (
                    canCopySenderAddress ? (
                      <AppTooltip text={isSenderCopied ? 'Copied' : `Copy ${message.senderAddress as string}`}><button
                        type="button"
                        className={isSenderCopied ? 'message-sender-copy copied' : 'message-sender-copy'}
                        onClick={() => {
                          onCopyWithFeedback(message.senderAddress as string, senderCopyKey).catch(() => {});
                        }}
                        aria-label={isSenderCopied ? 'Sender address copied' : `Copy sender address for ${senderLabel}`}
                      >
                        {isSenderCopied ? `${senderLabel} (copied)` : senderLabel}
                      </button></AppTooltip>
                    ) : (
                      <div style={{ fontSize: 12, opacity: 0.85, marginBottom: 4 }}>{senderLabel}</div>
                    )
                  ) : null}
                  {message.replyToText || message.replyToTxHash || typeof message.replyToBlockNumber === 'number' ? (
                    <AppTooltip text="Go to replied message"><button
                      type="button"
                      className="message-reply"
                      onClick={() =>
                        onJumpToReferencedMessage(
                          message.replyToMessageId,
                          message.replyToMessageAnchor,
                          message.replyToText,
                          message.replyToTxHash,
                          message.replyToBlockNumber,
                          message.replyToLogIndex
                        )
                      }
                      aria-label={`Go to replied message: ${getReplyReferenceFallbackLabel(message)}`}
                    >
                      {'\u21AA'} {getReplyReferenceFallbackLabel(message)}
                    </button></AppTooltip>
                  ) : null}
                  {parsedImageTag ? (
                    <ChatImage tag={message.text} parsed={parsedImageTag} messageTimestamp={message.timestamp} />
                  ) : messageDisplayText ? (
                    <div className="message-text">
                      <MessageTextWithLinks text={messageDisplayText} onOpenInternalLink={onOpenInternalAppLink} />
                    </div>
                  ) : null}
                  {messageReactions.length > 0 ? (
                    <div className="message-reactions">
                      {messageReactions.map((reaction) => (
                        <AppTooltip key={`${message.id}-${reaction.emoji}`} text={
                            walletPromptSensitiveActionsDisabled && !chatReactionV1Allowed
                              ? walletPromptSensitiveActionsTitle
                              : undefined
                          }><button
                          type="button"
                          className={reaction.reactedByMe ? 'message-reaction-chip active' : 'message-reaction-chip'}
                          onClick={() => {
                            onSendReaction(message, reaction.emoji).catch(() => {});
                          }}
                          disabled={
                            membershipEnded || !message.txHash ||
                            sendingReaction ||
                            reaction.reactedByMe ||
                            (walletPromptSensitiveActionsDisabled && !chatReactionV1Allowed)
                          }
                          aria-label={`${reaction.reactedByMe ? 'Your reaction' : 'Reaction'} ${reaction.emoji}, ${
                            reaction.count
                          } ${reaction.count === 1 ? 'reaction' : 'reactions'}`}
                        >
                          <span>{reaction.emoji}</span>
                          <span>{reaction.count}</span>
                        </button></AppTooltip>
                      ))}
                    </div>
                  ) : null}
                  {message.timestamp || deliveryLabel || message.accountRole === 'owner' ? (
                    <div className="message-meta">
                      {message.accountRole === 'owner' ? (
                        <span className="message-account-badge">Owner wallet</span>
                      ) : null}
                      {message.timestamp ? (
                        <span className="message-time">{formatMessageTime(message.timestamp)}</span>
                      ) : null}
                      {deliveryLabel ? (
                        <span
                          className={
                            message.deliveryState === 'failed'
                              ? 'message-delivery failed'
                              : message.deliveryState === 'pending' || message.deliveryState === 'submitted'
                                ? 'message-delivery pending'
                                : 'message-delivery sent'
                          }
                        >
                          {deliveryLabel}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
          </div>
        )}
      </div>

      {walletRecovery && <ChatWalletRecovery
        key={[walletRecovery.scope.chainId, walletRecovery.scope.contractAddress, walletRecovery.scope.ownerAddress, walletRecovery.scope.thread].join(':')}
        recovery={walletRecovery}
      />}
      {canUseMemberTools ? <GroupChatCompose
        replyPreviewText={replyingPreviewText}
        onCancelReply={onCancelReply}
        tipComposerOpen={tipComposerOpen}
        onToggleTipComposer={onToggleTipComposer}
        tipping={tipping}
        tipTokenSelection={tipTokenSelection}
        onTipTokenSelectionChange={onTipTokenSelectionChange}
        rewardTokenSymbol={rewardTokenSymbol}
        privateRewardTokenSymbol={privateRewardTokenSymbol}
        tipAmountInput={tipAmountInput}
        onTipAmountInputChange={onTipAmountInputChange}
        activeTipTokenSymbol={activeTipTokenSymbol}
        tipAmountWeiFromInput={tipAmountWeiFromInput}
        canSendGroupTipFromComposer={canSendGroupTipFromComposer}
        tipAmountExceedsBalance={tipAmountExceedsBalance}
        tipAmountSummaryLabel={tipAmountSummaryLabel}
        tipBalanceSummaryLabel={tipBalanceSummaryLabel}
        onSendTip={onSendTip}
        groupTipRecipientAddress={groupTipRecipientAddress}
        onGroupTipRecipientChange={onGroupTipRecipientChange}
        activeGroupTipRecipients={activeGroupTipRecipients}
        selectedGroupTipRecipient={selectedGroupTipRecipient}
        sendingGroupMessage={sendingGroupMessage}
        processingGroupAction={processingGroupAction || groupEpochSyncRequired}
        composerRef={composerRef}
        isMobileNav={isMobileNav}
        onSendImage={onSendImage}
        uploadingImage={uploadingImage}
        imageAttachmentStatus={imageAttachmentStatus}
        imageAttachDisabled={imageAttachDisabled || groupEpochSyncRequired}
        imageAttachTitle={imageAttachTitle}
        onDismissImageAttachmentStatus={onDismissImageAttachmentStatus}
        onSendMessage={onSendMessage}
        maxMessageLength={maxMessageLength}
        onMessageInputChange={onMessageInputChange}
        promptEstimate={promptEstimate}
        sendHoldReason={sendHoldReason}
      /> : null}
    </div>
  );
}
