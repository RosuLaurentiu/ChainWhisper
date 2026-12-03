import type { ChatMessage } from './appShared';
import { bytesToHex, hexToBytes, TEXT_ENCODER, toArrayBuffer } from './byteEncoding';
import { ChatImageConfirmError, confirmChatImageUpload, parseImageTag, type ChatImageConversationKind } from './imagePull';
import { PENDING_IMAGE_RETENTION_MINUTES } from '../../supabase/functions/_shared/chat-image';

type RetentionScope = Readonly<{
  chainId: string;
  contractAddress: string;
  kind: ChatImageConversationKind;
  ownerAddress: string;
  thread: string;
}>;

const STORAGE_PREFIX = 'chainwhisper:chat-image-retention:v1:';
export const CHAT_IMAGE_RETENTION_RETRY_MS = 15_000;
const RETENTION_WINDOW_MS = PENDING_IMAGE_RETENTION_MINUTES * 60_000;
const active = new Set<string>();
const retryAfter = new Map<string, number>();

export const createChatImageRetention = (
  scope: RetentionScope, ownerAesKey: string, isCurrent: () => boolean
) => {
  const contractAddress = scope.contractAddress.toLowerCase();
  const prefix = STORAGE_PREFIX +
    [scope.chainId, contractAddress, scope.ownerAddress.toLowerCase(), scope.kind, scope.thread.toLowerCase()].join(':') + ':';
  const keyFor = async (blobId: string) => prefix +
    bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(blobId))));
  const openKey = async () => {
    const bytes = hexToBytes(ownerAesKey, 'Unlock privacy to recover attachment confirmation.');
    try {
      if (![16, 24, 32].includes(bytes.length)) throw new Error('Unlock privacy to recover attachment confirmation.');
      const material = await crypto.subtle.importKey('raw', toArrayBuffer(bytes), 'HKDF', false, ['deriveKey']);
      return crypto.subtle.deriveKey({
        name: 'HKDF', hash: 'SHA-256', salt: TEXT_ENCODER.encode('ChainWhisper chat image retention v1'),
        info: TEXT_ENCODER.encode(prefix)
      }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    } finally { bytes.fill(0); }
  };
  const stillCurrent = () => {
    if (!isCurrent()) throw new Error('Wallet or conversation changed during attachment confirmation.');
  };

  return {
    scope,
    remember: async (blobId: string, token: string) => {
      stillCurrent();
      if (!/^[0-9a-f]{64}$/u.test(token)) throw new Error('Invalid attachment confirmation token.');
      const key = await keyFor(blobId);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({
        name: 'AES-GCM', iv, additionalData: TEXT_ENCODER.encode(key)
      }, await openKey(), toArrayBuffer(hexToBytes(token)));
      const saved = [Date.now() + RETENTION_WINDOW_MS, bytesToHex(iv), bytesToHex(new Uint8Array(data))].join(':');
      stillCurrent();
      const storage = window.localStorage;
      storage.setItem(key, saved);
      active.add(key);
      return (settled: boolean) => {
        active.delete(key);
        if (settled && storage.getItem(key) === saved) storage.removeItem(key);
      };
    },
    resume: async (messages: readonly ChatMessage[]) => {
      stillCurrent();
      const storage = window.localStorage;
      const now = Date.now();
      const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i))
        .filter((key): key is string => key !== null && key.startsWith(prefix));
      const pending = new Map<string, string>();
      let retry = false;
      for (const key of keys) {
        const saved = storage.getItem(key);
        if (!saved) continue;
        const expires = Number(saved.split(':', 1)[0]);
        if (!Number.isSafeInteger(expires) || expires <= now) {
          if (!active.has(key) && storage.getItem(key) === saved) storage.removeItem(key);
          retryAfter.delete(key);
        } else if (!active.has(key)) {
          if ((retryAfter.get(key) ?? 0) <= now) pending.set(key, saved);
          else retry = true;
        } else {
          retry = true;
        }
      }
      if (!pending.size) return retry;

      for (const message of messages) {
        if (!isCurrent()) return false;
        const identity = scope.kind === 'direct' ? message.directV2 : message.groupV2;
        const thread = identity?.protocol === 'direct-v2' ? identity.conversationId : identity?.groupId;
        if (message.direction !== 'outgoing' || identity?.contentState !== 'available' ||
            identity.finality !== 'finalized' || thread?.toLowerCase() !== scope.thread.toLowerCase() ||
            identity.chainId !== scope.chainId || identity.contractAddress.toLowerCase() !== contractAddress ||
            !/^0x[0-9a-f]{64}$/iu.test(identity.transactionHash)) continue;
        const image = parseImageTag(message.text);
        if (!image) continue;
        const key = await keyFor(image.blobId);
        const saved = pending.get(key);
        if (!saved || storage.getItem(key) !== saved || active.has(key)) continue;
        const [, iv, ciphertext] = saved.split(':');
        if (!/^[0-9a-f]{24}$/u.test(iv) || !/^[0-9a-f]{96}$/u.test(ciphertext)) continue;
        active.add(key);
        try {
          const bytes = new Uint8Array(await crypto.subtle.decrypt({
            name: 'AES-GCM', iv: toArrayBuffer(hexToBytes(iv)), additionalData: TEXT_ENCODER.encode(key)
          }, await openKey(), toArrayBuffer(hexToBytes(ciphertext))));
          stillCurrent();
          const token = bytesToHex(bytes);
          bytes.fill(0);
          await confirmChatImageUpload(image.blobId, identity.transactionHash, token);
          if (storage.getItem(key) === saved) storage.removeItem(key);
          retryAfter.delete(key);
        } catch (error) {
          if (error instanceof ChatImageConfirmError && !error.retryable) {
            if (storage.getItem(key) === saved) storage.removeItem(key);
            retryAfter.delete(key);
          } else {
            retryAfter.set(key, Date.now() + CHAT_IMAGE_RETENTION_RETRY_MS);
            retry = true;
          }
        } finally {
          active.delete(key);
          pending.delete(key);
        }
        if (!pending.size) break;
      }
      return retry;
    }
  };
};

export type ChatImageRetention = ReturnType<typeof createChatImageRetention>;
