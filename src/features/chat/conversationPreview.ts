import { getMessageDisplayText, parseTradeOfferMessagePayload, type ChatMessage } from '../../lib/appShared';
import { parseImageTag } from '../../lib/imagePull';

export type ConversationPreview = {
  /** One line of the last message, for the conversation list. */
  text: string;
  timestamp?: number;
};

const PREVIEW_MAX_LENGTH = 80;

/**
 * The last message of a conversation as one short line (CW-198). It reads only messages that the page already
 * holds for display, so it shows nothing while privacy is locked. A reaction is not a message. An image and a
 * trade offer show a name, not their payload.
 */
export const getConversationPreview = (messages: ChatMessage[] | undefined): ConversationPreview | null => {
  if (!messages) {
    return null;
  }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const rawText = message.text ?? '';
    if (message.reactionEmoji && rawText.trim().length === 0) {
      continue;
    }
    const body = parseImageTag(rawText)
      ? 'Image'
      : parseTradeOfferMessagePayload(rawText)
        ? 'Trade offer'
        : getMessageDisplayText(rawText, message.direction).replace(/\s+/g, ' ').trim();
    if (!body) {
      continue;
    }
    const short = body.length > PREVIEW_MAX_LENGTH ? `${body.slice(0, PREVIEW_MAX_LENGTH - 1)}…` : body;
    return {
      text: message.direction === 'outgoing' && !message.isSystem ? `You: ${short}` : short,
      timestamp: message.timestamp
    };
  }
  return null;
};
