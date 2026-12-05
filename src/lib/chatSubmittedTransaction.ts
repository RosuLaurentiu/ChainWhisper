import { keccak256, toUtf8Bytes } from '@coti-io/coti-ethers';
import type { AbstractProvider, JsonRpcSigner, TransactionRequest } from '@coti-io/coti-ethers';
import { isWalletSendNotDispatched } from '../features/wallet/hooks/useSharedWalletSigner';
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

type ChatWalletReader = Pick<AbstractProvider, 'getBlockNumber' | 'getTransaction' | 'waitForTransaction'> & {
  getBlock(number: number): Promise<{ hash: string | null } | null>;
};

const walletRejected = (error: unknown) => {
  const cause = error as { code?: unknown; info?: { error?: { code?: unknown } } } | null;
  return cause?.code === 4001 || cause?.code === 'ACTION_REJECTED' && cause.info?.error?.code === 4001;
};

export class ChatWalletSendHeldError extends Error {
  constructor(message: string = CHAT_SEND_HELD_FOR_SUBMITTED_REASON) {
    super(message);
    this.name = 'ChatWalletSendHeldError';
  }
}

export class ChatWalletResponseUnknownError extends ChatWalletSendHeldError {
  constructor() {
    super('The wallet did not return a transaction hash for your previous message. Check wallet activity and wait for Chat history before sending again.');
    this.name = 'ChatWalletResponseUnknownError';
  }
}

export type ChatWalletAttempt = Readonly<{
  scope: PendingMessageScope;
  epoch: bigint;
  senderSequence: bigint;
  readNextSequenceAt: (epoch: bigint, blockTag: number) => Promise<bigint>;
  readCurrentEpochAt?: (blockTag: number) => Promise<bigint>;
}>;

const walletStartSuffix = 'wallet-start';
const readWalletStart = (saved: string) => {
  const match = /^\["([1-9]\d{0,19})","([1-9]\d{0,19})"(?:,"(0x[0-9a-f]{64})")?\]$/u.exec(saved);
  return match ? { epoch: BigInt(match[1]), senderSequence: BigInt(match[2]), callHash: match[3] } : null;
};

const walletStartKey = (scope: PendingMessageScope) => pendingPrefix(scope) + walletStartSuffix;
const walletStartChange = 'chainwhisper-chat-wallet-start';
const notifyWalletStart = () => window.dispatchEvent?.(new Event(walletStartChange));

const removeWalletStart = (storage: Storage, key: string, value: string) => {
  if (storage.getItem(key) !== value) return false;
  storage.removeItem(key);
  notifyWalletStart();
  return true;
};

const chatCallHash = (data: string | null | undefined, value: bigint): string | undefined =>
  typeof data === 'string' && /^0x(?:[0-9a-f]{2}){4,}$/iu.test(data) && value >= 0n
    ? keccak256(toUtf8Bytes(JSON.stringify([data.toLowerCase(), value.toString()])))
    : undefined;

export const subscribeChatWalletStart = (listener: () => void): (() => void) => {
  window.addEventListener('storage', listener);
  window.addEventListener(walletStartChange, listener);
  return () => {
    window.removeEventListener('storage', listener);
    window.removeEventListener(walletStartChange, listener);
  };
};

export const readChatWalletStartStatus = (scope: PendingMessageScope): 'checkable' | 'earlier-record' | null => {
  try {
    const storage = window.localStorage;
    const saved = storage.getItem(walletStartKey(scope));
    if (saved !== null && readWalletStart(saved)?.callHash) return 'checkable';
    const pending = pendingKeys(storage, pendingPrefix(scope));
    if (pending.some(key => parsePendingBinding(storage.getItem(key)) !== null)) return 'checkable';
    return saved === null && pending.length === 0 ? null : 'earlier-record';
  } catch { return null; }
};

const readPendingChatMessageHashes = (scope: PendingMessageScope): string[] | undefined => {
  try {
    const prefix = pendingPrefix(scope);
    return pendingKeys(window.localStorage, prefix).map(key => key.slice(prefix.length));
  } catch { return undefined; }
};

export type ChatWalletRecoveryResult = 'confirmed' | 'reverted' | 'pending' | 'different' | 'no-record';
export type ChatWalletRecovery = Readonly<{
  scope: PendingMessageScope;
  messages: readonly ChatMessage[];
  check: (hash: string) => Promise<ChatWalletRecoveryResult>;
}>;

export const readChatWalletRecoveryHashes = (scope: PendingMessageScope, messages: readonly ChatMessage[]): string[] => {
  try {
    const storage = window.localStorage;
    const prefix = pendingPrefix(scope);
    // A conversation holds further sends until its saved request settles.
    const knownKey = pendingKeys(storage, prefix).find(key =>
      TRANSACTION_HASH_PATTERN.test(key.slice(prefix.length)) && parsePendingBinding(storage.getItem(key)) !== null);
    const known = knownKey ? [knownKey.slice(prefix.length)] : [];
    const saved = storage.getItem(walletStartKey(scope));
    const start = saved === null ? null : readWalletStart(saved);
    if (!known.length && !start?.callHash) return [];
    for (let index = messages.length - 1; index >= 0; index--) {
      const { direction, directV2, groupV2 } = messages[index];
      const source = directV2 ?? groupV2;
      const thread = directV2 ? `direct:${directV2.conversationId}` : `group:${groupV2?.groupId}`;
      if (direction !== 'outgoing' || !source || !['confirmed', 'finalized'].includes(source.finality) ||
          thread.toLowerCase() !== scope.thread.toLowerCase() || source.chainId !== scope.chainId.toString() ||
          !same(source.contractAddress, scope.contractAddress) ||
          start?.callHash && (source.epoch !== start.epoch.toString() || source.senderSequence !== start.senderSequence.toString())) continue;
      const hash = source.transactionHash.toLowerCase();
      if (!TRANSACTION_HASH_PATTERN.test(hash)) continue;
      if (!known.includes(hash)) known.push(hash);
      break;
    }
    return known;
  } catch { return []; }
};

export const reconcileChatWalletRecovery = async (
  scope: PendingMessageScope,
  check: () => Promise<ChatWalletRecoveryResult>,
  isOwnerScopeCurrent: () => boolean,
  onSettled: (isCleared: (message: Pick<ChatMessage, 'direction' | 'deliveryState' | 'txHash'>) => boolean) => void
): Promise<ChatWalletRecoveryResult> => {
  const before = readPendingChatMessageHashes(scope);
  const result = await check();
  if (!isOwnerScopeCurrent() || (result !== 'confirmed' && result !== 'reverted') || !before?.length) return result;
  const after = readPendingChatMessageHashes(scope);
  if (!after) return result;
  const cleared = new Set(before.filter(hash => !after.includes(hash)));
  if (cleared.size) onSettled(message =>
    message.direction === 'outgoing' && message.deliveryState === 'submitted' &&
    cleared.has(message.txHash?.toLowerCase() ?? ''));
  return result;
};

type WalletStartReceiptReader = Pick<ChatReceiptReader, 'getBlockNumber' | 'getTransactionReceipt'> & {
  getBlock(number: number): Promise<{ hash: string | null; transactions: readonly string[] } | null>;
  getTransaction(hash: string): Promise<(ChatMessageTransaction & {
    chainId: bigint; data: string; value: bigint; blockNumber: number | null; blockHash: string | null;
  }) | null>;
};

export const checkChatWalletStartReceipt = async (
  scope: PendingMessageScope,
  txHash: string,
  reader: WalletStartReceiptReader,
  assertCurrent: () => void | Promise<void>
): Promise<ChatWalletRecoveryResult> => {
  const hash = txHash.trim().toLowerCase();
  if (!TRANSACTION_HASH_PATTERN.test(hash) || BigInt(hash) === 0n) return 'different';
  const key = walletStartKey(scope);
  const locks = window.navigator.locks;
  if (!locks) return 'pending';
  return locks.request(key, { ifAvailable: true }, async lock => {
    if (!lock) return 'pending';
    await assertCurrent();
    const storage = window.localStorage;
    const saved = storage.getItem(key);
    const start = saved === null ? null : readWalletStart(saved);
    const prefix = pendingPrefix(scope);
    const pending = pendingKeys(storage, prefix).map(pendingKey => {
      const record = storage.getItem(pendingKey);
      return { key: pendingKey, record, binding: parsePendingBinding(record) };
    });
    if (saved === null && pending.length === 0) return 'no-record';
    if (!start?.callHash && !pending.some(row => row.binding)) return 'different';
    const [tx, receipt, head] = await Promise.all([
      reader.getTransaction(hash), reader.getTransactionReceipt(hash), reader.getBlockNumber()
    ]);
    if (!tx || !receipt) return 'pending';
    if (tx.chainId !== scope.chainId || !same(tx.hash, hash) || !same(tx.from, scope.ownerAddress) ||
        !same(tx.to, scope.contractAddress) || !same(receipt.hash, hash) ||
        !same(receipt.from, scope.ownerAddress) || !same(receipt.to, scope.contractAddress)) return 'different';
    const callHash = chatCallHash(tx.data, tx.value);
    const exact = pending.find(row => row.key === prefix + hash && row.binding);
    if (exact?.binding?.callHash && exact.binding.callHash !== callHash) return 'different';
    const matchingStart = !!callHash && start?.callHash === callHash;
    const known = exact ?? (callHash ? pending.find(row => row.binding?.callHash === callHash) : undefined);
    if (!known && !matchingStart) return 'different';
    // A reverted call did not consume the message sequence. Require its original hash or nonce.
    if (receipt.status === 0 && !exact &&
        (!known || !validNonce(tx.nonce) || known.binding?.nonce !== tx.nonce)) return 'pending';
    if (!validNonce(head) || !validNonce(receipt.blockNumber) || head - receipt.blockNumber < 5 ||
        !receipt.blockHash || tx.blockNumber !== receipt.blockNumber || !same(tx.blockHash, receipt.blockHash) ||
        receipt.status !== 1 && receipt.status !== 0) return 'pending';
    const canonical = await reader.getBlock(receipt.blockNumber);
    if (!canonical || !same(canonical.hash, receipt.blockHash) ||
        !canonical.transactions.some(item => same(item, hash))) return 'pending';
    await assertCurrent();
    if (storage.getItem(key) !== saved || (known && storage.getItem(known.key) !== known.record)) return 'pending';
    if (known) storage.removeItem(known.key);
    if (matchingStart && saved !== null) removeWalletStart(storage, key, saved);
    else notifyWalletStart();
    return receipt.status === 1 ? 'confirmed' : 'reverted';
  });
};

const resolveWalletStart = async (reader: ChatWalletReader, attempt: ChatWalletAttempt, saved: string) => {
  const prior = readWalletStart(saved);
  if (!prior || attempt.epoch < prior.epoch ||
      attempt.epoch === prior.epoch && attempt.senderSequence <= prior.senderSequence) return false;
  const finalized = await reader.getBlockNumber() - 5;
  if (!validNonce(finalized)) return false;
  const before = await reader.getBlock(finalized);
  if (!before?.hash) return false;
  const superseded = attempt.epoch > prior.epoch && attempt.readCurrentEpochAt
    ? await attempt.readCurrentEpochAt(finalized) === attempt.epoch
    : false;
  const consumed = superseded || await attempt.readNextSequenceAt(prior.epoch, finalized) > prior.senderSequence;
  const after = await reader.getBlock(finalized);
  // Both contracts permanently reject sends with a consumed sequence or a superseded epoch.
  return consumed && after?.hash === before.hash;
};

export const submitChatMessageToWallet = async (
  signer: Pick<JsonRpcSigner, 'sendUncheckedTransaction'>,
  request: TransactionRequest,
  reader: ChatWalletReader,
  useNativeWait: boolean,
  attempt: ChatWalletAttempt
) => {
  const before = useNativeWait ? await reader.getBlockNumber() : undefined;
  const prefix = pendingPrefix(attempt.scope);
  const key = walletStartKey(attempt.scope);
  const submit = async (storage?: Storage) => {
    const callHash = storage ? chatCallHash(request.data, BigInt(request.value ?? 0)) : undefined;
    const saved = JSON.stringify([attempt.epoch.toString(), attempt.senderSequence.toString(), callHash]);
    if (storage) {
      if (!callHash) throw new Error('The App could not record this message before opening the wallet.');
      const knownHashes = pendingKeys(storage, prefix);
      if (knownHashes.length) throw new ChatWalletSendHeldError();
      const prior = storage.getItem(key);
      if (prior !== null && (!await resolveWalletStart(reader, attempt, prior).catch(() => false) ||
          storage.getItem(key) !== prior)) throw new ChatWalletResponseUnknownError();
      storage.setItem(key, saved);
      notifyWalletStart();
    }
    let response: unknown;
    try {
      // The SDK's sendTransaction polls for the full transaction before returning its hash.
      response = await signer.sendUncheckedTransaction(request);
    } catch (error) {
      if (!storage) throw error;
      if (isWalletSendNotDispatched(error) || walletRejected(error)) {
        removeWalletStart(storage, key, saved);
        throw error;
      }
      throw new ChatWalletResponseUnknownError();
    }
    const hash = typeof response === 'string' ? response.toLowerCase() : '';
    if (!TRANSACTION_HASH_PATTERN.test(hash) || BigInt(hash) === 0n) {
      throw new ChatWalletResponseUnknownError();
    }
    let lookup: ReturnType<typeof reader.getTransaction> | undefined;
    const readTransaction = () => lookup ??= reader.getTransaction(hash);
    const lookupNonce = async (scope: PendingMessageScope) => nonceOf(await readTransaction(), scope, hash);
    const wait = async () => {
      if (before === undefined) throw new ChatTransactionUnconfirmedError(CHAT_MESSAGE_SUBMITTED_NOTICE, hash);
      const observed = await readTransaction();
      const receipt = observed
        ? await observed.replaceableTransaction(before).wait(1, 180_000)
        : await reader.waitForTransaction(hash, 1, 180_000);
      if (!receipt) throw new ChatTransactionUnconfirmedError(CHAT_MESSAGE_SUBMITTED_NOTICE, hash);
      return receipt;
    };
    const clearPending = storage ? rememberPendingChatMessage(attempt.scope, { txHash: hash, lookupNonce, callHash }) : undefined;
    if (storage) removeWalletStart(storage, key, saved);
    return { hash, lookupNonce, wait, clearPending };
  };
  if (typeof window === 'undefined') return submit();
  const locks = window.navigator.locks;
  if (!locks) throw new Error('This browser cannot safely track a wallet request for Chat.');
  return locks.request(key, { ifAvailable: true }, lock => {
    if (!lock) throw new Error('A wallet request for this conversation is open in another tab.');
    return submit(window.localStorage);
  });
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

const pendingKeys = (storage: Storage, prefix: string): string[] =>
  Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((key): key is string => key !== null && key.startsWith(prefix) && key !== prefix + walletStartSuffix);

const same = (left: string | null, right: string): boolean => left?.toLowerCase() === right.toLowerCase();
const validNonce = (nonce: unknown): nonce is number =>
  typeof nonce === 'number' && Number.isSafeInteger(nonce) && nonce >= 0;

const parsePendingBinding = (saved: string | null) => {
  if (saved === null) return null;
  const match = /^(0|[1-9][0-9]*)?(?::(0x[0-9a-f]{64}))?$/u.exec(saved);
  if (!match) return null;
  const nonce = match[1] === undefined ? undefined : Number(match[1]);
  if (nonce !== undefined && !validNonce(nonce)) return null;
  return { nonce, callHash: match[2] };
};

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
  for (const key of pendingKeys(storage, prefix)) {
    const saved = storage.getItem(key);
    if (saved === null) continue;
    const hash = key.slice(prefix.length);
    const binding = parsePendingBinding(saved);
    if (!TRANSACTION_HASH_PATTERN.test(hash) || !binding ||
        !await terminal({ hash, nonce: binding.nonce }).catch(() => false)) {
      throw new ChatWalletSendHeldError();
    }
    if (storage.getItem(key) === saved) {
      storage.removeItem(key);
      notifyWalletStart();
    }
  }
};

export const rememberPendingChatMessage = (
  scope: PendingMessageScope,
  transaction: { txHash: string; nonce?: number; lookupNonce?: ChatMessageNonceLookup; callHash?: string }
): (() => void) => {
  if (typeof window === 'undefined') return () => {};
  const hash = transaction.txHash.toLowerCase();
  if (!TRANSACTION_HASH_PATTERN.test(hash)) return () => {};
  const key = pendingPrefix(scope) + hash;
  const suffix = transaction.callHash ? ':' + transaction.callHash : '';
  let value = (validNonce(transaction.nonce) ? String(transaction.nonce) : '') + suffix;
  try {
    const storage = window.localStorage;
    storage.setItem(key, value);
    notifyWalletStart();
    if (!validNonce(transaction.nonce) && transaction.lookupNonce) {
      void transaction.lookupNonce(scope).then(nonce => {
        if (!validNonce(nonce) || storage.getItem(key) !== value) return;
        const updated = String(nonce) + suffix;
        storage.setItem(key, updated);
        value = updated;
        notifyWalletStart();
      }).catch(() => { /* Keep the saved hash when the nonce is unavailable. */ });
    }
    return () => {
      try {
        removeWalletStart(storage, key, value);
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
