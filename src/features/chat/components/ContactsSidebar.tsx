import { memo, type Ref } from 'react';
import {
  formatMessageTimestamp,
  isWalletAddress,
  shortenAddress,
  type ChatMessage,
  type Contact,
  type GroupInvite,
  type GroupSummary
} from '../../../lib/appShared';
import { AppTooltip } from '../../../shared/ui/AppTooltip';
import { formatConversationTime } from '../../../lib/messageTime';
import { getConversationPreview } from '../conversationPreview';
import ChatMoreMenu from './ChatMoreMenu';

type ContactGroupPanelRatio = {
  contactsPanelFlex: number;
  groupsPanelFlex: number;
};

type ContactsSidebarProps = {
  directDiscoveryState?: 'loading' | 'partial' | 'ready' | 'error';
  directDiscoveryError?: string;
  hasOlderContacts?: boolean;
  directRequestPeers?: ReadonlySet<string>;
  refreshingContacts: boolean;
  canRefreshContacts: boolean;
  groupDiscoveryState?: 'loading' | 'ready' | 'error';
  groupDiscoveryError?: string;
  hasOlderGroups?: boolean;
  nicknameEditorRef: Ref<HTMLDivElement>;
  nicknameMaxBytes: number;
  hasAesReady: boolean;
  canSavePublicName: boolean;
  walletAddress: string;
  onNicknameInputChange: (value: string) => void;
  onSaveNickname: () => void;
  hasUnreadConversations: boolean;
  readStateActionsDisabled: boolean;
  walletPromptSensitiveActionsTitle: string;
  onMarkAllConversationsAsRead: () => void;
  onForceSync: () => void;
  syncingHistory: boolean;
  syncingGroups: boolean;
  onOpenNewChat: () => void;
  showHiddenContacts: boolean;
  onToggleShowHiddenContacts: () => void;
  hiddenContactsCount: number;
  hiddenContactsLabel: string;
  contactGroupPanelRatio: ContactGroupPanelRatio;
  visibleSortedContacts: Contact[];
  contactsListEmptyMessage: string;
  activeContact: string | null;
  isConversationStateSyncPending: (address: string) => boolean;
  conversationMetadataActionsDisabled: boolean;
  messagesByContact: Record<string, ChatMessage[]>;
  lastCopiedKey: string | null;
  unreadMap: Record<string, boolean>;
  onCopyWithFeedback: (value: string, feedbackKey: string) => Promise<void>;
  onActivateContact: (address: string) => void;
  onRemoveContact: (address: string) => void;
  sortedGroupInvites: GroupInvite[];
  onAcceptGroupInvite: (groupId: number) => void;
  onDeclineGroupInvite: (groupId: number) => void;
  processingGroupAction: boolean;
  sortedGroups: GroupSummary[];
  activeGroupId: number | null;
  messagesByGroup: Record<string, ChatMessage[]>;
  unreadGroupMap: Record<string, boolean>;
  onActivateGroup: (groupId: number) => void;
  error: string;
};

function ContactsSidebar({
  directDiscoveryState = 'loading',
  directDiscoveryError,
  hasOlderContacts,
  directRequestPeers,
  refreshingContacts,
  canRefreshContacts,
  groupDiscoveryState,
  groupDiscoveryError,
  hasOlderGroups,
  nicknameEditorRef,
  nicknameMaxBytes,
  hasAesReady,
  canSavePublicName,
  walletAddress,
  onNicknameInputChange,
  onSaveNickname,
  hasUnreadConversations,
  readStateActionsDisabled,
  walletPromptSensitiveActionsTitle,
  onMarkAllConversationsAsRead,
  onForceSync,
  syncingHistory,
  syncingGroups,
  onOpenNewChat,
  showHiddenContacts,
  onToggleShowHiddenContacts,
  hiddenContactsCount,
  contactGroupPanelRatio,
  visibleSortedContacts,
  contactsListEmptyMessage,
  activeContact,
  isConversationStateSyncPending,
  messagesByContact,
  unreadMap,
  onActivateContact,
  sortedGroupInvites,
  onAcceptGroupInvite,
  onDeclineGroupInvite,
  processingGroupAction,
  sortedGroups,
  activeGroupId,
  messagesByGroup,
  unreadGroupMap,
  onActivateGroup,
  error
}: ContactsSidebarProps) {
  sortedGroups = sortedGroups.filter(group => group.membershipEnded !== true);
  if (!hasAesReady) {
    visibleSortedContacts = [];
    sortedGroups = [];
    sortedGroupInvites = [];
    hiddenContactsCount = 0;
    showHiddenContacts = false;
  }
  const syncInProgress = syncingHistory || syncingGroups || refreshingContacts;
  const directDiscoveryMessage = !hasAesReady
    ? 'Locked.'
    : directDiscoveryState === 'error'
      ? !canRefreshContacts ? 'Direct Chat setup is unavailable.' : visibleSortedContacts.length > 0
        ? 'Direct conversations may be incomplete. Select Refresh to try again.'
        : 'Direct conversations unavailable. Select Refresh to try again.'
      : directDiscoveryState === 'partial' || hasOlderContacts
        ? 'More Direct conversations may remain. Select Refresh to load more.'
        : directDiscoveryState === 'loading' ? 'Loading Direct conversations…' : '';

  return (
    <aside className="contacts-sidebar">
      <div className="contacts-toolbar">
        <button
          type="button"
          className="contact contacts-toolbar-btn contacts-toolbar-btn-primary"
          onClick={onOpenNewChat}
          disabled={!hasAesReady || !walletAddress}
        >
          New chat
        </button>
        <AppTooltip text={syncInProgress ? 'Refreshing…' : 'Refresh'}>
          <button
            type="button"
            className={syncInProgress ? 'contact contacts-toolbar-btn contacts-toolbar-icon is-busy' : 'contact contacts-toolbar-btn contacts-toolbar-icon'}
            onClick={onForceSync}
            disabled={syncInProgress || !hasAesReady}
            aria-label={syncInProgress ? 'Refreshing…' : 'Refresh'}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
              <path
                d="M20 11a8 8 0 0 0-14.3-4.3L4 8.5M4 13a8 8 0 0 0 14.3 4.3L20 15.5M4 4v4.5h4.5M20 20v-4.5h-4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </AppTooltip>
        <ChatMoreMenu label="Chat settings" className="contacts-toolbar-menu">
          <span className="chat-more-menu-label" id="chat-public-name-label">Public name</span>
          <div className="contact-profile-editor-wrap">
            <div
              ref={nicknameEditorRef}
              className="contact-profile-editor"
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="false"
              aria-label="Name"
              data-placeholder="Choose name"
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  if (canSavePublicName) onSaveNickname();
                  event.currentTarget.blur();
                }
              }}
              onInput={(event) => {
                const raw = event.currentTarget.textContent ?? '';
                const singleLine = raw.replace(/\r?\n/g, '').slice(0, nicknameMaxBytes);
                if (singleLine !== raw) {
                  event.currentTarget.textContent = singleLine;
                }
                onNicknameInputChange(singleLine);
              }}
            />
            <AppTooltip text="Saved publicly by your wallet in ChainWhisper Chat V2">
              <button
                type="button"
                className="contact-profile-editor-action"
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={onSaveNickname}
                disabled={!canSavePublicName || !walletAddress}
              >
                Save
              </button>
            </AppTooltip>
          </div>
          <AppTooltip text={readStateActionsDisabled ? walletPromptSensitiveActionsTitle : undefined}>
            <button
              type="button"
              className="contact chat-more-menu-item"
              onClick={onMarkAllConversationsAsRead}
              disabled={readStateActionsDisabled || !hasUnreadConversations}
            >
              Mark all as read
            </button>
          </AppTooltip>
          <button
            type="button"
            className={showHiddenContacts ? 'contact chat-more-menu-item active' : 'contact chat-more-menu-item'}
            onClick={onToggleShowHiddenContacts}
            aria-pressed={showHiddenContacts}
            disabled={!showHiddenContacts && hiddenContactsCount === 0}
          >
            {showHiddenContacts ? 'Back to main chats' : `Hidden chats (${hiddenContactsCount})`}
          </button>
        </ChatMoreMenu>
      </div>

      <div
        className="contact-profile-card contact-profile-card-scroll contact-profile-card-contacts"
        style={{ flexGrow: contactGroupPanelRatio.contactsPanelFlex }}
      >
        <div className="contacts-panel-header">
          <span className="contact-profile-label">{showHiddenContacts ? 'Hidden chats' : 'Contacts'}</span>
          {showHiddenContacts ? (
            <button type="button" className="contact contacts-panel-back" onClick={onToggleShowHiddenContacts}>
              Back to main chats
            </button>
          ) : null}
        </div>
        {directDiscoveryMessage ? (
          <div className="contacts-empty-state" role="status">
            {directDiscoveryMessage}
            {hasAesReady && directDiscoveryState === 'error' && directDiscoveryError ? (
              <details><summary>Error details</summary>{directDiscoveryError}</details>
            ) : null}
          </div>
        ) : null}
        <ul className="contacts-list contacts-list-scroll contacts-main-list">
          {visibleSortedContacts.length === 0 ? (
            directDiscoveryMessage ? null : <li className="contacts-empty-state">{contactsListEmptyMessage}</li>
          ) : (
            visibleSortedContacts.map((contact) => {
              const normalizedAddress = contact.address.toLowerCase();
              const isRequest = hasAesReady && directRequestPeers?.has(normalizedAddress);
              const isActive = activeContact?.toLowerCase() === normalizedAddress;
              const conversationStatePending = isConversationStateSyncPending(contact.address);
              const isHidden = Boolean(contact.hidden || contact.muted);
              const displayName = contact.savedName?.trim() || contact.name?.trim() || '';
              const hasName = Boolean(displayName);
              const hasConversation = (messagesByContact[normalizedAddress]?.length ?? 0) > 0;
              const preview = getConversationPreview(messagesByContact[normalizedAddress]);
              const previewTime = formatConversationTime(preview?.timestamp);
              const hasUnread = hasConversation && unreadMap[normalizedAddress];

              return (
                <li key={contact.address}>
                  <div
                    className={
                      conversationStatePending
                        ? isActive
                          ? 'contact-card active syncing'
                          : isHidden
                            ? 'contact-card hidden syncing'
                            : 'contact-card syncing'
                        : isActive
                          ? 'contact-card active'
                          : isHidden
                            ? 'contact-card hidden'
                            : 'contact-card'
                    }
                    role="button"
                    tabIndex={0}
                    onClick={() => onActivateContact(contact.address)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onActivateContact(contact.address);
                      }
                    }}
                  >
                    <div className="contact-top">
                      <AppTooltip text={contact.address}>
                        <div className="contact-main">
                          <span className="contact-name-inline">{hasName ? displayName : shortenAddress(contact.address)}</span>
                          {preview ? (
                            <span className="contact-preview">{preview.text}</span>
                          ) : hasName ? (
                            <span className="contact-address">{shortenAddress(contact.address)}</span>
                          ) : null}
                        </div>
                      </AppTooltip>
                      {previewTime || hasUnread || isHidden || isRequest ? (
                        <div className="contact-row-side">
                          {previewTime ? <span className="contact-row-time">{previewTime}</span> : null}
                          {isRequest ? <span className="contact-row-time">Message request</span> : null}
                          {hasUnread ? (
                            <span className="contact-unread-mark" aria-label="Unread messages">New</span>
                          ) : isHidden ? (
                            <span className="contact-row-time">Hidden</span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })
          )}
        </ul>
      </div>

      <div
        className="contact-profile-card contact-profile-card-scroll contact-profile-card-groups"
        style={{ flexGrow: contactGroupPanelRatio.groupsPanelFlex }}
      >
        {sortedGroupInvites.length > 0 ? (
          <>
            <span className="contact-profile-label">Group invites ({sortedGroupInvites.length})</span>
            <ul className="contacts-list contacts-list-scroll groups-invites-list">
              {sortedGroupInvites.map((invite) => (
                <li key={`invite-${invite.groupId}`}>
                  <div className="contact-card contact-card-invite">
                    <div className="contact-top">
                      <div className="contact-main">
                        <span className="contact-name-inline">
                          {(invite.title ?? `Group ${invite.groupId}`) +
                            ` (#${invite.groupId})` +
                            (invite.isPrivate ? ' \u00B7 Private' : '')}
                        </span>
                      </div>
                    </div>
                    <div className="contact-row-meta">
                      From {isWalletAddress(invite.inviter) ? shortenAddress(invite.inviter) : invite.inviter || 'unknown'}
                      {invite.expiresAt > 0 ? ` \u00B7 expires ${formatMessageTimestamp(invite.expiresAt)}` : ''}
                    </div>
                    <div className="contact-invite-actions">
                      <button
                        type="button"
                        className="contact contact-invite-accept"
                        onClick={() => onAcceptGroupInvite(invite.groupId)}
                        disabled={processingGroupAction}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        className="contact"
                        onClick={() => onDeclineGroupInvite(invite.groupId)}
                        disabled={processingGroupAction}
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : null}

        <span className="contact-profile-label">Groups</span>
        <ul className="contacts-list contacts-list-scroll groups-main-list">
          {sortedGroups.length > 0 && groupDiscoveryState === 'loading' ? (
            <li className="contacts-empty-state" role="status">More group details are loading…</li>
          ) : null}
          {hasAesReady && hasOlderGroups && sortedGroups.length > 0 && groupDiscoveryState === 'ready' ? (
            <li className="contacts-empty-state" role="status">Older groups load in the background.</li>
          ) : null}
          {groupDiscoveryState === 'error' ? (
            <li className="contacts-empty-state" role="status">
              {sortedGroups.length === 0 ? 'Groups unavailable. Select Refresh to try again.' : 'Groups may be incomplete. Select Refresh to try again.'}
              {groupDiscoveryError ? <details><summary>Error details</summary><p>{groupDiscoveryError}</p></details> : null}
            </li>
          ) : null}
          {sortedGroups.length === 0 && groupDiscoveryState === 'loading' ? (
            <li className="contacts-empty-state" role="status">Loading groups…</li>
          ) : sortedGroups.length === 0 ? (
            groupDiscoveryState === 'error' ? null : <li className="contacts-empty-state">{!hasAesReady ? 'Locked.' : hasOlderGroups ? 'Loading older groups…' : 'No groups yet.'}</li>
          ) : sortedGroups.map((group) => {
            const isActive = activeGroupId === group.id;
            const groupTitle = group.title || `Group ${group.id}`;
            const groupKey = String(group.id);
            const hasConversation = (!group.membershipEnded && group.lastTimestamp > 0) || (messagesByGroup[groupKey]?.length ?? 0) > 0;
            const hasUnread = !group.membershipEnded && unreadGroupMap[groupKey];
            const preview = group.membershipEnded ? null : getConversationPreview(messagesByGroup[groupKey]);
            const previewTime = group.membershipEnded ? '' : formatConversationTime(preview?.timestamp ?? group.lastTimestamp);

            return (
              <li key={`group-${group.id}`}>
                <div
                  className={isActive ? 'contact-card active' : 'contact-card'}
                  role="button"
                  tabIndex={0}
                  onClick={() => onActivateGroup(group.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onActivateGroup(group.id);
                    }
                  }}
                >
                  <div className="contact-top">
                    <div className="contact-main">
                      <span className="contact-name-inline">
                        {groupTitle} (#{group.id})
                        {group.isPrivate ? ' \u00B7 Private' : ''}
                      </span>
                      <span className={preview ? 'contact-preview' : 'contact-row-meta'}>
                        {group.membershipEnded
                          ? 'Membership ended'
                          : preview
                            ? preview.text
                            : `${group.memberCount} ${group.memberCount === 1 ? 'member' : 'members'}`}
                      </span>
                    </div>
                    {previewTime || (hasConversation && hasUnread) ? (
                      <div className="contact-row-side">
                        {previewTime ? <span className="contact-row-time">{previewTime}</span> : null}
                        {hasConversation && hasUnread ? (
                          <span className="contact-unread-mark" aria-label="Unread group messages">New</span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {error ? <p className="error">{error}</p> : null}
    </aside>
  );
}

export default memo(ContactsSidebar);
