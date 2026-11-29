import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../../lib/appShared';
import { getConversationPreview } from './conversationPreview';

const message = (overrides: Partial<ChatMessage>): ChatMessage => ({ id: 'm', direction: 'incoming', text: '', ...overrides });

describe('getConversationPreview (CW-198)', () => {
  it('returns nothing for no messages', () => {
    expect(getConversationPreview(undefined)).toBeNull();
    expect(getConversationPreview([])).toBeNull();
  });

  it('uses the last message with text and marks your own', () => {
    expect(getConversationPreview([
      message({ text: 'Hello', timestamp: 10 }),
      message({ text: '  Agreed.\nSee you.  ', direction: 'outgoing', timestamp: 20 })
    ])).toEqual({ text: 'You: Agreed. See you.', timestamp: 20 });
  });

  it('skips a reaction and shortens a long message', () => {
    const preview = getConversationPreview([
      message({ text: 'x'.repeat(200), timestamp: 10 }),
      message({ text: '', reactionEmoji: '+', timestamp: 20 })
    ]);
    expect(preview?.timestamp).toBe(10);
    expect(preview?.text.length).toBe(80);
    expect(preview?.text.endsWith('…')).toBe(true);
  });
});
