import type { AbstractProvider, JsonRpcSigner, TransactionRequest } from '@coti-io/coti-ethers';
import type { ChatMessage } from './appShared';

/**
 * A chat transaction that the wallet broadcast, but whose receipt the App could
 * not read. The message can still confirm on COTI, so callers must not mark it
 * failed and must not send it again. History reconciles it by transaction hash.
 */
export class ChatTransactionUnconfirmedError extends Error {
  readonly code = 'CHAT_TRANSACTION_UNCONFIRMED' as const;
  readonly txHash: string;

  constructor(message: string, txHash: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'ChatTransactionUnconfirmedError';
    this.txHash = txHash.toLowerCase();
    if (options && 'cause' in options) {
      Object.defineProperty(this, 'cause', { value: options.cause, enumerable: false });
    }
  }
}

const TRANSACTION_HASH_PATTERN = /^0x[0-9a-f]{64}$/u;

export const submitChatMessageToWallet = async (
  signer: Pick<JsonRpcSigner, 'sendUncheckedTransaction'>,
  request: TransactionRequest,
  reader: Pick<AbstractProvider, 'getBlockNumber' | 'getTransaction' | 'waitForTransaction'>,
  useNativeWait: boolean
) => {
  const before = useNativeWait ? await reader.getBlockNumber() : undefined;
  // The SDK's sendTransaction polls for the full transaction before returning its hash.
  const response: unknown = await signer.sendUncheckedTransaction(request);
  const hash = typeof response === 'string' ? response.toLowerCase() : '';
  if (!TRANSACTION_HASH_PATTERN.test(hash) || BigInt(hash) === 0n) {
    throw new Error('The wallet returned an invalid message transaction hash. Check wallet activity before sending again.');
  }
  let lookup: ReturnType<typeof reader.getTransaction> | undefined;
  const readTransaction = () => lookup ??= reader.getTransaction(hash);
  return {
    hash,
    lookupNonce: async (scope: PendingMessageScope) => nonceOf(await readTransaction(), scope, hash),
    wait: async () => {
      if (before === undefined) throw new ChatTransactionUnconfirmedError(CHAT_MESSAGE_SUBMITTED_NOTICE, hash);
      const observed = await readTransaction();
      const receipt = observed
        ? await observed.replaceableTransaction(before).wait(1, 180_000)
        : await reader.waitForTransaction(hash, 1, 180_000);
      if (!receipt) throw new ChatTransactionUnconfirmedError(CHAT_MESSAGE_SUBMITTED_NOTICE, hash);
      return receipt;
    }
  };
};

/** Returns the broadcast hash when the error proves only that confirmation is unknown. */
export const getSubmittedChatTransactionHash = (error: unknown): string | null => {
  if (!(error instanceof ChatTransactionUnconfirmedError)) return null;
  return TRANSACTION_HASH_PATTERN.test(error.txHash) ? error.txHash : null;
};

/**
 * Native ethers wait errors that prove an outcome keep their meaning: a
 * replacement is reconciled by the caller and CALL_EXCEPTION is a reverted
 * receipt. Every other wait failure leaves the broadcast transaction unknown.
 */
export const wrapNativeChatTransactionWait = (
  nativeWait: () => Promise<unknown>,
  txHash: string,
  message: string
): (() => Promise<unknown>) => async () => {
  try {
    return await nativeWait();
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'TRANSACTION_REPLACED' || code === 'CALL_EXCEPTION') throw error;
    const detail = error instanceof Error && error.message ? error.message : message;
    throw new ChatTransactionUnconfirmedError(detail, txHash, { cause: error });
  }
};

export const CHAT_MESSAGE_SUBMITTED_NOTICE =
  'Message submitted. COTI has not confirmed it yet. It will appear when history shows the transaction. Do not send it again.';

export const CHAT_SEND_HELD_FOR_SUBMITTED_REASON =
  'Your previous message here is waiting for COTI confirmation. You can send again after it confirms.';

export type PendingMessageScope = Readonly<{
  chainId: bigint;
  contractAddress: string;
  ownerAddress: string;
  thread: string;
}>;

export type PendingMessage = Readonly<{ hash: string; nonce?: number }>;
export type ChatMessageNonceLookup = (scope: PendingMessageScope) => Promise<number | undefined>;
type ChatMessageTransaction = { hash: string; from: string; to: string | null; nonce: number };
type ChatReceiptReader = {
  getBlockNumber(): Promise<number>;
  getBlock(number: number): Promise<{ hash: string | null } | null>;
  getTransactionCount(owner: string, number: number): Promise<number>;
  getTransaction?(hash: string): Promise<ChatMessageTransaction | null>;
  getTransactionReceipt(hash: string): Promise<{
    hash: string;
    blockNumber: number;
    blockHash: string;
    from: string;
    to: string | null;
    status: number | null;
  } | null>;
};

const pendingPrefix = (scope: PendingMessageScope) =>
  `chainwhisper:chat-message-pending:v1:${scope.chainId}:${scope.contractAddress.toLowerCase()}:` +
  `${scope.ownerAddress.toLowerCase()}:${scope.thread.toLowerCase()}:`;

const same = (left: string | null, right: string): boolean => left?.toLowerCase() === right.toLowerCase();
const validNonce = (nonce: unknown): nonce is number =>
  typeof nonce === 'number' && Number.isSafeInteger(nonce) && nonce >= 0;

const nonceOf = (
  observed: ChatMessageTransaction | null | undefined, scope: PendingMessageScope, hash: string
): number | undefined =>
  observed && same(observed.hash, hash) && same(observed.from, scope.ownerAddress) &&
  same(observed.to, scope.contractAddress) && validNonce(observed.nonce) ? observed.nonce : undefined;

export const isChatMessageTerminal = async (
  reader: ChatReceiptReader,
  scope: PendingMessageScope,
  pending: PendingMessage
): Promise<boolean> => {
  const finalized = await reader.getBlockNumber() - 5;
  if (!validNonce(finalized)) return false;
  const receipt = await reader.getTransactionReceipt(pending.hash);
  if (receipt) {
    if (!same(receipt.hash, pending.hash) || !same(receipt.from, scope.ownerAddress) ||
        !same(receipt.to, scope.contractAddress) || ![0, 1].includes(receipt.status ?? -1) ||
        !validNonce(receipt.blockNumber) || receipt.blockNumber > finalized) return false;
    const block = await reader.getBlock(receipt.blockNumber);
    return block?.hash === receipt.blockHash;
  }
  const nonce = pending.nonce ?? nonceOf(await reader.getTransaction?.(pending.hash), scope, pending.hash);
  if (!validNonce(nonce)) return false;
  // A nonce consumed at a canonical mature block makes a dropped or replaced transaction impossible to mine.
  const before = await reader.getBlock(finalized);
  if (!before?.hash) return false;
  const next = await reader.getTransactionCount(scope.ownerAddress, finalized);
  const after = await reader.getBlock(finalized);
  return validNonce(next) && next > nonce && after?.hash === before.hash;
};

export const requireNoPendingChatMessage = async (
  scope: PendingMessageScope,
  terminal: (pending: PendingMessage) => Promise<boolean>
): Promise<void> => {
  if (typeof window === 'undefined') return;
  const storage = window.localStorage;
  const prefix = pendingPrefix(scope);
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((key): key is string => key !== null && key.startsWith(prefix));
  for (const key of keys) {
    const saved = storage.getItem(key);
    if (saved === null) continue;
    const hash = key.slice(prefix.length);
    const nonce = saved === '' ? undefined : Number(saved);
    if (!TRANSACTION_HASH_PATTERN.test(hash) || (saved !== '' && (!/^(0|[1-9][0-9]*)$/u.test(saved) || !validNonce(nonce))) ||
        !await terminal({ hash, nonce }).catch(() => false)) {
      throw new Error(CHAT_SEND_HELD_FOR_SUBMITTED_REASON);
    }
    if (storage.getItem(key) === saved) storage.removeItem(key);
  }
};

export const rememberPendingChatMessage = (
  scope: PendingMessageScope,
  transaction: { txHash: string; nonce?: number; lookupNonce?: ChatMessageNonceLookup }
): (() => void) => {
  if (typeof window === 'undefined') return () => {};
  const hash = transaction.txHash.toLowerCase();
  if (!TRANSACTION_HASH_PATTERN.test(hash)) return () => {};
  const key = pendingPrefix(scope) + hash;
  let value = validNonce(transaction.nonce) ? String(transaction.nonce) : '';
  try {
    const storage = window.localStorage;
    storage.setItem(key, value);
    if (value === '' && transaction.lookupNonce) {
      void transaction.lookupNonce(scope).then(nonce => {
        if (!validNonce(nonce) || storage.getItem(key) !== value) return;
        storage.setItem(key, String(nonce));
        value = String(nonce);
      }).catch(() => { /* Keep the saved hash when the nonce is unavailable. */ });
    }
    return () => {
      try {
        if (storage.getItem(key) === value) storage.removeItem(key);
      } catch { /* The next send can reconcile the retained hash against the chain. */ }
    };
  } catch (cause) {
    throw new ChatTransactionUnconfirmedError(CHAT_MESSAGE_SUBMITTED_NOTICE, hash, { cause });
  }
};

/**
 * A send reads the next sender sequence from confirmed chain state. While an
 * outgoing message of this conversation is 'submitted' (broadcast, not yet
 * confirmed), a new send reads the same sequence and reverts on COTI. Hold new
 * sends to this conversation until history confirms or replaces that message.
 */
export const getChatSendHoldReason = (
  messages: readonly Pick<ChatMessage, 'direction' | 'deliveryState'>[]
): string | null =>
  messages.some((message) => message.direction === 'outgoing' && message.deliveryState === 'submitted')
    ? CHAT_SEND_HELD_FOR_SUBMITTED_REASON
    : null;
