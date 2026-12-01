import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import ContactsSidebar from './ContactsSidebar';

function renderSidebar(overrides: Partial<ComponentProps<typeof ContactsSidebar>> = {}) {
  const props = {
    nicknameEditorRef: { current: null },
    nicknameMaxBytes: 32,
    hasAesReady: true,
    canSavePublicName: true,
    walletAddress: '0xowner',
    onNicknameInputChange: vi.fn(),
    onSaveNickname: vi.fn(),
    hasUnreadConversations: false,
    readStateActionsDisabled: false,
    walletPromptSensitiveActionsTitle: '',
    onMarkAllConversationsAsRead: vi.fn(),
    onForceSync: vi.fn(),
    syncingHistory: false,
    syncingGroups: false,
    refreshingContacts: false,
    canRefreshContacts: true,
    onOpenNewChat: vi.fn(),
    showHiddenContacts: false,
    onToggleShowHiddenContacts: vi.fn(),
    hiddenContactsCount: 0,
    hiddenContactsLabel: 'hidden chats',
    contactGroupPanelRatio: { contactsPanelFlex: 1, groupsPanelFlex: 1 },
    visibleSortedContacts: [],
    contactsListEmptyMessage: 'No contacts yet.',
    activeContact: null,
    isConversationStateSyncPending: () => false,
    conversationMetadataActionsDisabled: false,
    messagesByContact: {},
    lastCopiedKey: null,
    unreadMap: {},
    onCopyWithFeedback: vi.fn(async () => undefined),
    onActivateContact: vi.fn(),
    onRemoveContact: vi.fn(),
    sortedGroupInvites: [],
    onAcceptGroupInvite: vi.fn(),
    onDeclineGroupInvite: vi.fn(),
    processingGroupAction: false,
    sortedGroups: [],
    activeGroupId: null,
    messagesByGroup: {},
    unreadGroupMap: {},
    onActivateGroup: vi.fn(),
    error: '',
    ...overrides
  } as ComponentProps<typeof ContactsSidebar>;

  return renderToStaticMarkup(createElement(ContactsSidebar, props));
}

describe('ContactsSidebar group discovery status', () => {
  it('uses Refresh as the only discovery control', () => {
    const markup = renderSidebar({ hasOlderContacts: true, hasOlderGroups: true });
    expect(markup.match(/aria-label="Refresh"/g)).toHaveLength(1);
    expect(markup).not.toContain('Refresh Direct conversations');
    expect(markup).not.toContain('Load older conversations');
    expect(markup).not.toContain('Load older groups');
  });
  it('keeps verified groups selectable while remaining coverage loads', () => {
    const markup = renderSidebar({ groupDiscoveryState: 'loading', sortedGroups: [
      { id: 7, title: 'Verified group', isPrivate: true, memberCount: 2, lastTimestamp: 0,
        admin: '0xowner', createdAt: 0, members: [], membersLoaded: false, lastBlock: 0 }
    ] });
    expect(markup).toContain('Verified group (#7)');
    expect(markup).toContain('More group details are loading');
    expect(markup).not.toContain('No groups yet.');
  });

  it('shows a loading status while group discovery is in progress', () => {
    const markup = renderSidebar({ groupDiscoveryState: 'loading' });

    expect(markup).toContain('role="status"');
    expect(markup).toContain('Loading groups…');
    expect(markup).not.toContain('No groups yet.');
  });

  it('shows a retry status when group discovery fails', () => {
    const markup = renderSidebar({ groupDiscoveryState: 'error' });

    expect(markup).toContain('role="status"');
    expect(markup).toContain('Groups unavailable. Select Refresh to try again.');
    expect(markup).not.toContain('No groups yet.');
  });

  it('shows the group empty state after discovery is ready or its optional status is absent', () => {
    expect(renderSidebar({ groupDiscoveryState: 'ready' })).toContain('No groups yet.');
    expect(renderSidebar()).toContain('No groups yet.');
  });

  it('marks an empty recent group page as incomplete', () => {
    const markup = renderSidebar({ groupDiscoveryState: 'ready', hasOlderGroups: true });
    expect(markup).toContain('Loading older groups…');
    expect(markup).not.toContain('No groups yet.');
    expect(renderSidebar({ groupDiscoveryState: 'ready', hasOlderGroups: true, sortedGroups: [
      { id: 7, title: 'Known group', isPrivate: false, memberCount: 2, lastTimestamp: 0,
        admin: '0xowner', createdAt: 0, members: [], lastBlock: 0 }
    ] })).toContain('Older groups load in the background.');
    const locked = renderSidebar({ hasAesReady: false, hasOlderGroups: true });
    expect(locked).toContain('Locked.');
    expect(locked).not.toContain('Older groups load in the background.');
  });

  it('keeps discovered groups visible when refresh fails', () => {
    const markup = renderSidebar({
      groupDiscoveryState: 'error',
      groupDiscoveryError: 'Group discovery (message history): Read unavailable.',
      error: 'Existing action error.',
      sortedGroups: [{ id: 7, title: 'Project group', isPrivate: false, memberCount: 2, lastTimestamp: 0,
        admin: '0xowner', createdAt: 0, members: [], lastBlock: 0 }]
    });

    expect(markup).toContain('Groups may be incomplete. Select Refresh to try again.');
    expect(markup).toContain('Group discovery (message history): Read unavailable.');
    expect(markup).toContain('<summary>Error details</summary>');
    expect(markup).toContain('Existing action error.');
    expect(markup).toContain('Project group (#7)');
  });
});

it('omits confirmed former memberships from normal Group navigation', () => {
  const markup = renderSidebar({ groupDiscoveryState: 'ready', unreadGroupMap: { '4': true }, sortedGroups: [
    { id: 4, title: 'Group #4', isPrivate: true, membershipEnded: true, memberCount: 99,
      lastTimestamp: 100, admin: '0xowner', createdAt: 0, members: [], lastBlock: 0 }
  ] });
  expect(markup).not.toContain('Group #4 (#4)');
  expect(markup).not.toContain('Membership ended');
  expect(markup).not.toContain('M: 99');
  expect(markup).not.toContain('Unread group messages');
  expect(markup).toContain('No groups yet.');
});

it.each(['loading', 'error'] as const)('keeps memberships without confirmed end during %s discovery', (groupDiscoveryState) => {
  const markup = renderSidebar({ groupDiscoveryState, sortedGroups: [
    { id: 7, title: 'Current group', isPrivate: true, memberCount: 2,
      lastTimestamp: 100, admin: '0xowner', createdAt: 0, members: [], lastBlock: 0 }
  ] });
  expect(markup).toContain('Current group (#7)');
});

describe('ContactsSidebar Direct discovery status', () => {
  it('marks older conversations as incomplete and preserves privacy lock', () => {
    expect(renderSidebar({ directDiscoveryState: 'ready', hasOlderContacts: true }))
      .toContain('More Direct conversations may remain. Select Refresh to load more.');
    expect(renderSidebar({ hasOlderContacts: true, hasAesReady: false })).toContain('Locked.');
  });
  it('hides cached saved contact names and private group titles on privacy lock', () => {
    const markup = renderSidebar({ hasAesReady: false, visibleSortedContacts: [{ address: '0x1111111111111111111111111111111111111111', savedName: 'Secret saved peer' }], sortedGroups: [{ id: 7, title: 'Secret group', isPrivate: true, memberCount: 2, lastTimestamp: 0, admin: '0xowner', createdAt: 0, members: [], lastBlock: 0 }] });
    expect(markup).toContain('Locked.');
    expect(markup).not.toContain('Secret saved peer');
    expect(markup).not.toContain('Secret group');
  });
  it('shows Direct setup errors without claiming the list is empty', () => {
    const markup = renderSidebar({ directDiscoveryState: 'error', canRefreshContacts: false, directDiscoveryError: 'Secure nonce storage unavailable.' });
    expect(markup).toContain('Direct Chat setup is unavailable.');
    expect(markup).not.toContain('Select Refresh to try again.');
    expect(markup).toContain('Secure nonce storage unavailable.');
    expect(markup).not.toContain('No contacts yet.');
  });

  it.each(['loading', 'partial', 'error'] as const)('does not imply empty contacts while discovery is %s', (state) => {
    const markup = renderSidebar({ directDiscoveryState: state });
    expect(markup).not.toContain('No contacts yet.');
    expect(markup).toContain('role="status"');
    expect(markup).toContain(state === 'error' ? 'Direct conversations unavailable. Select Refresh to try again.'
      : state === 'partial' ? 'More Direct conversations may remain. Select Refresh to load more.' : 'Loading Direct conversations…');
  });

  it('shows empty contacts only after the index is ready, and shows privacy lock separately', () => {
    expect(renderSidebar({ directDiscoveryState: 'ready' })).toContain('No contacts yet.');
    const locked = renderSidebar({ hasAesReady: false });
    expect(locked).not.toContain('No contacts yet.');
    expect(locked).toContain('Locked.');
  });

  it('keeps known contacts and Direct refresh available when Group sync or Direct discovery fails', () => {
    const markup = renderSidebar({ syncingGroups: true, directDiscoveryState: 'error',
      directDiscoveryError: 'Contract admission failed.', visibleSortedContacts: [
        { address: '0x1111111111111111111111111111111111111111', name: 'Known peer' }
      ] });
    expect(markup).toContain('Known peer');
    expect(markup).toContain('Direct conversations may be incomplete. Select Refresh to try again.');
    expect(markup).toContain('Contract admission failed.');
    expect(markup).toContain('Refreshing…');
  });
});

describe('ContactsSidebar compact layout (CW-198)', () => {
  const peer = `0x${'3'.repeat(40)}`;
  const withUnread = {
    directDiscoveryState: 'ready' as const,
    visibleSortedContacts: [{ address: peer, name: 'bob.trades' }],
    messagesByContact: { [peer]: [{ id: 'm1' }] },
    unreadMap: { [peer]: true },
    hiddenContactsCount: 2
  } as unknown as Partial<ComponentProps<typeof ContactsSidebar>>;

  it('puts the main actions in one toolbar and the rare actions in the settings menu', () => {
    const markup = renderSidebar(withUnread);
    const toolbar = markup.slice(markup.indexOf('class="contacts-toolbar"'), markup.indexOf('contact-profile-card-contacts'));
    expect(toolbar).toContain('>New chat<');
    expect(toolbar).toContain('aria-label="Refresh"');
    expect(toolbar).toContain('aria-label="Chat settings"');
    expect(toolbar).toContain('aria-label="Name"');
    expect(toolbar).toContain('>Mark all as read<');
    expect(toolbar).toContain('>Hidden chats (2)<');
  });

  it('marks an unread conversation with text and does not copy from the row', () => {
    const markup = renderSidebar(withUnread);
    expect(markup).toContain('aria-label="Unread messages">New<');
    expect(markup).not.toContain('Hide conversation');
    expect(markup).toContain('class="contact-address">0x3333');
    expect(markup).not.toContain('contact-copy');
    expect(renderSidebar({ ...withUnread, unreadMap: {} })).not.toContain('contact-unread-mark');
  });

  it('gives a visible way back from the hidden chats view', () => {
    const markup = renderSidebar({ ...withUnread, showHiddenContacts: true });
    expect(markup).toContain('class="contact contacts-panel-back"');
    expect(markup).toContain('>Hidden chats<');
    expect(renderSidebar(withUnread)).not.toContain('contacts-panel-back');
  });

  it('shows a group invite and a group row without abbreviations', () => {
    const markup = renderSidebar({
      groupDiscoveryState: 'ready',
      sortedGroupInvites: [{ groupId: 11, title: 'OTC desk', isPrivate: true, inviter: peer, expiresAt: 0 }],
      sortedGroups: [{ id: 7, title: 'BCN traders', isPrivate: false, memberCount: 1, lastTimestamp: 0, admin: '0xowner', createdAt: 0, members: [], lastBlock: 0 }],
      unreadGroupMap: { '7': true },
      messagesByGroup: { '7': [{ id: 'g1' }] }
    } as unknown as Partial<ComponentProps<typeof ContactsSidebar>>);
    expect(markup).toContain('From 0x3333');
    expect(markup).toContain('>Accept<');
    expect(markup).toContain('>Decline<');
    expect(markup).toContain('1 member');
    expect(markup).not.toContain('M: 1');
    expect(markup).toContain('aria-label="Unread group messages">New<');
  });
});

describe('ContactsSidebar row preview (CW-198)', () => {
  const peer = `0x${'4'.repeat(40)}`;
  const now = Math.floor(Date.now() / 1000);
  const base = { directDiscoveryState: 'ready' as const, groupDiscoveryState: 'ready' as const };

  it('labels a request while it is pending and privacy is unlocked', () => {
    const row = { ...base, visibleSortedContacts: [{ address: peer, savedName: 'Dana' }] };
    const directRequestPeers = new Set([peer]);
    expect(renderSidebar({ ...row, hasAesReady: true, directRequestPeers })).toContain('Message request');
    expect(renderSidebar({ ...row, hasAesReady: true, directRequestPeers: new Set() })).not.toContain('Message request');
    expect(renderSidebar({ ...row, hasAesReady: false, directRequestPeers })).not.toContain('Message request');
  });

  it('shows the last message and its time, and skips a reaction', () => {
    const markup = renderSidebar({
      ...base,
      visibleSortedContacts: [{ address: peer, savedName: 'Dana' }],
      messagesByContact: {
        [peer]: [
          { id: 'm1', direction: 'incoming', text: 'First line', timestamp: now - 120 },
          { id: 'm2', direction: 'outgoing', text: 'I send it now.', timestamp: now - 60 },
          { id: 'm3', direction: 'incoming', text: '', reactionEmoji: '+', timestamp: now - 30 }
        ]
      }
    } as unknown as Partial<ComponentProps<typeof ContactsSidebar>>);
    expect(markup).toContain('class="contact-preview">You: I send it now.<');
    expect(markup).toContain('class="contact-row-time"');
    expect(markup).not.toContain('class="contact-address"');
  });

  it('shows no private text while privacy is locked', () => {
    const markup = renderSidebar({
      ...base,
      hasAesReady: false,
      visibleSortedContacts: [{ address: peer, savedName: 'Dana' }],
      messagesByContact: { [peer]: [{ id: 'm1', direction: 'incoming', text: 'Secret line', timestamp: now }] }
    } as unknown as Partial<ComponentProps<typeof ContactsSidebar>>);
    expect(markup).not.toContain('Secret line');
    expect(markup).not.toContain('Dana');
  });

  it('shows the last group message in place of the member count, and names the invites', () => {
    const group = { id: 7, title: 'BCN traders', isPrivate: false, memberCount: 3, lastTimestamp: now, admin: '0xowner', createdAt: 0, members: [], lastBlock: 0 };
    const markup = renderSidebar({
      ...base,
      sortedGroups: [group],
      messagesByGroup: { '7': [{ id: 'g1', direction: 'incoming', text: 'Pool price moved.', timestamp: now }] },
      sortedGroupInvites: [{ groupId: 11, title: 'OTC desk', isPrivate: true, inviter: peer, expiresAt: 0 }]
    } as unknown as Partial<ComponentProps<typeof ContactsSidebar>>);
    expect(markup).toContain('class="contact-preview">Pool price moved.<');
    expect(markup).not.toContain('3 members');
    expect(markup).toContain('>Group invites (1)<');
    expect(markup).not.toContain('>Invites<');
  });
});
