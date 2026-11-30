import { BrowserProvider, getAddress, type JsonRpcSigner } from '@coti-io/coti-ethers';
import type { CotiReadProvider } from './appShared/core';

const UINT256_MAX = (1n << 256n) - 1n;
const ZERO_ADDRESS = `0x${'00'.repeat(20)}`;

declare const OWNER_TRADE_V2_CAPABILITY_BRAND: unique symbol;
export type OwnerTradeV2MetaMaskCapability = Readonly<{
  readonly [OWNER_TRADE_V2_CAPABILITY_BRAND]: true;
}>;

export type OwnerTradeV2CapabilityBinding = Readonly<{
  assertCurrent: () => void | Promise<void>;
  assertSnapshotCurrent: () => void | Promise<void>;
  browserProvider: BrowserProvider;
  readProvider?: CotiReadProvider;
  chainId: bigint;
  ownerAddress: string;
  signer: JsonRpcSigner;
}>;

const CAPABILITIES = new WeakMap<object, OwnerTradeV2CapabilityBinding>();
const RECEIPT_POLL_INTERVAL_MS = 2_000;
const RECEIPT_TIMEOUT_MS = 300_000;

const uint = (value: unknown, label: string): bigint => {
  let parsed: bigint;
  try {
    parsed = BigInt(value as bigint);
  } catch {
    throw new Error(`${label} must be an unsigned integer.`);
  }
  if (parsed < 0n || parsed > UINT256_MAX) throw new Error(`${label} is out of range.`);
  return parsed;
};

const address = (value: unknown, label: string): string => {
  if (typeof value !== 'string') throw new Error(`${label} is invalid.`);
  let normalized: string;
  try {
    normalized = getAddress(value.trim()).toLowerCase();
  } catch {
    throw new Error(`${label} is invalid.`);
  }
  if (normalized === ZERO_ADDRESS) throw new Error(`${label} cannot be zero.`);
  return normalized;
};

export const getOwnerTradeV2CapabilityBinding = (
  capability: OwnerTradeV2MetaMaskCapability
): OwnerTradeV2CapabilityBinding => {
  const binding = capability && CAPABILITIES.get(capability);
  if (!binding) throw new Error('OTC V2 requires a current owner browser-wallet capability.');
  return binding;
};

/**
 * Uses the independent COTI provider for ordinary view calls whenever the
 * production wallet capability has one. Keeping public reads off the injected
 * wallet avoids extension request pressure; the signer remains the fallback
 * for isolated tests and older explicitly constructed capabilities.
 */
export const getOwnerTradeV2ReadRunner = (
  bindingOrCapability: OwnerTradeV2CapabilityBinding | OwnerTradeV2MetaMaskCapability
): CotiReadProvider | JsonRpcSigner => {
  const binding = CAPABILITIES.has(bindingOrCapability as object)
    ? getOwnerTradeV2CapabilityBinding(bindingOrCapability as OwnerTradeV2MetaMaskCapability)
    : bindingOrCapability as OwnerTradeV2CapabilityBinding;
  return binding.readProvider ?? binding.signer;
};

export const assertOwnerTradeV2CapabilityCurrent = async (
  bindingOrCapability: OwnerTradeV2CapabilityBinding | OwnerTradeV2MetaMaskCapability
): Promise<void> => {
  const binding = CAPABILITIES.has(bindingOrCapability as object)
    ? getOwnerTradeV2CapabilityBinding(bindingOrCapability as OwnerTradeV2MetaMaskCapability)
    : bindingOrCapability as OwnerTradeV2CapabilityBinding;
  if (!(binding.browserProvider instanceof BrowserProvider) || binding.signer.provider !== binding.browserProvider) {
    throw new Error('OTC V2 capability is not bound to its exact COTI BrowserProvider.');
  }
  await binding.assertCurrent();
};

export const assertOwnerTradeV2CapabilitySnapshotCurrent = async (
  bindingOrCapability: OwnerTradeV2CapabilityBinding | OwnerTradeV2MetaMaskCapability
): Promise<void> => {
  const binding = CAPABILITIES.has(bindingOrCapability as object)
    ? getOwnerTradeV2CapabilityBinding(bindingOrCapability as OwnerTradeV2MetaMaskCapability)
    : bindingOrCapability as OwnerTradeV2CapabilityBinding;
  if (!(binding.browserProvider instanceof BrowserProvider) || binding.signer.provider !== binding.browserProvider) {
    throw new Error('OTC V2 capability is not bound to its exact COTI BrowserProvider.');
  }
  await binding.assertSnapshotCurrent();
};

const TRANSACTION_HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;

/**
 * The wallet sent a transaction and its result is not known (CW-201). Nothing after a send can undo it, so every
 * failure that follows a send is this error: a stopped receipt read, a timeout, a wallet session change or an
 * unreadable wallet answer. The UI shows it as "uncertain" and must not offer the action as a plain failure.
 */
export class OwnerTradeV2UnconfirmedError extends Error {
  readonly code = 'OTC_V2_TRANSACTION_UNCONFIRMED' as const;
  /** Hash of the sent transaction, when the wallet gave one. */
  readonly txHash: string | null;
  /** The failure that followed the send. */
  declare readonly cause?: unknown;

  constructor(txHash: string | null, options: { cause?: unknown; message?: string } = {}) {
    const hash = typeof txHash === 'string' && TRANSACTION_HASH_PATTERN.test(txHash) ? txHash.toLowerCase() : null;
    super(options.message
      ?? 'The transaction was submitted, but its confirmation is unavailable. Do not send it again. Check wallet activity.');
    this.name = 'OwnerTradeV2UnconfirmedError';
    this.txHash = hash;
    if ('cause' in options) Object.defineProperty(this, 'cause', { value: options.cause, enumerable: false });
  }
}

/** Finds the unconfirmed-send error in an error or in its causes. */
export const getOwnerTradeV2UnconfirmedError = (error: unknown): OwnerTradeV2UnconfirmedError | null => {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    if (current instanceof OwnerTradeV2UnconfirmedError) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
};

/** The hash that a wallet answer holds, or that a send error reports for a transaction it did broadcast. */
export const readSubmittedTransactionHash = (value: unknown): string | null => {
  if (!value || typeof value !== 'object') return null;
  const record = value as { hash?: unknown; info?: { sendTransactionHash?: unknown } | null };
  for (const candidate of [record.hash, record.info?.sendTransactionHash]) {
    if (typeof candidate === 'string' && TRANSACTION_HASH_PATTERN.test(candidate)) return candidate.toLowerCase();
  }
  return null;
};

/**
 * Runs the wallet send. The wallet library can reject after the broadcast, when it cannot read the transaction
 * back; that error carries the hash. Such a send is unconfirmed, not failed.
 */
export const sendOwnerTradeV2Transaction = async <T>(send: () => Promise<T>): Promise<T> => {
  try {
    return await send();
  } catch (error) {
    const hash = readSubmittedTransactionHash({ info: (error as { info?: { sendTransactionHash?: unknown } } | null)?.info });
    if (hash) throw new OwnerTradeV2UnconfirmedError(hash, { cause: error });
    throw error;
  }
};

/** Runs the steps that follow a wallet send. A failure there becomes the unconfirmed-send error with the hash. */
export const afterOwnerTradeV2Send = async <T>(sent: unknown, steps: () => T | Promise<T>): Promise<T> => {
  try {
    return await steps();
  } catch (error) {
    if (getOwnerTradeV2UnconfirmedError(error)) throw error;
    throw new OwnerTradeV2UnconfirmedError(readSubmittedTransactionHash(sent), { cause: error });
  }
};

/**
 * Confirms a submitted owner transaction without polling through the browser-wallet provider. A read that fails
 * stops the wait (no retry against a refusing RPC). Every stop after the first valid call is an unconfirmed send.
 */
export const waitForOwnerTradeV2Receipt = async (
  bindingOrCapability: OwnerTradeV2CapabilityBinding | OwnerTradeV2MetaMaskCapability,
  transactionHash: string,
  options: Readonly<{ pollIntervalMs?: number; timeoutMs?: number; finalityLagBlocks?: bigint }> = {}
): Promise<unknown> => {
  const binding = CAPABILITIES.has(bindingOrCapability as object)
    ? getOwnerTradeV2CapabilityBinding(bindingOrCapability as OwnerTradeV2MetaMaskCapability)
    : bindingOrCapability as OwnerTradeV2CapabilityBinding;
  const hash = /^0x[0-9a-fA-F]{64}$/.test(transactionHash) ? transactionHash.toLowerCase() : '';
  if (!hash) throw new Error('OTC V2 transaction hash is invalid.');
  if (!binding.readProvider) throw new Error('OTC V2 independent receipt confirmation is unavailable.');
  const pollIntervalMs = options.pollIntervalMs ?? RECEIPT_POLL_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? RECEIPT_TIMEOUT_MS;
  const finalityLagBlocks = options.finalityLagBlocks === undefined ? 0n : options.finalityLagBlocks;
  if (typeof finalityLagBlocks !== 'bigint' || finalityLagBlocks < 0n || finalityLagBlocks >= (1n << 64n)) {
    throw new Error('OTC V2 receipt finality lag is invalid.');
  }
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 0 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error('OTC V2 receipt polling configuration is invalid.');
  }
  const startedAt = Date.now();
  let receipt: Awaited<ReturnType<CotiReadProvider['getTransactionReceipt']>> = null;
  try {
    while (Date.now() - startedAt < timeoutMs) {
      receipt ??= await binding.readProvider.getTransactionReceipt(hash);
      if (receipt) {
        if (finalityLagBlocks === 0n) return receipt;
        if (!Number.isSafeInteger(receipt.blockNumber) || receipt.blockNumber < 0 ||
            !/^0x[0-9a-fA-F]{64}$/.test(receipt.blockHash)) {
          throw new Error('OTC V2 receipt finality block is invalid.');
        }
        const blockNumber = BigInt(receipt.blockNumber);
        const latest: unknown = await binding.readProvider.send('eth_blockNumber', []);
        if (typeof latest !== 'string' || !/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(latest) || BigInt(latest) >= (1n << 64n)) {
          throw new Error('OTC V2 receipt finality head is invalid.');
        }
        if (BigInt(latest) >= blockNumber + finalityLagBlocks) {
          const block: unknown = await binding.readProvider.send('eth_getBlockByNumber', [`0x${blockNumber.toString(16)}`, false]);
          const canonical = block as { number?: unknown; hash?: unknown } | null;
          if (!canonical || canonical.number !== `0x${blockNumber.toString(16)}` ||
              typeof canonical.hash !== 'string' || canonical.hash.toLowerCase() !== receipt.blockHash.toLowerCase()) {
            throw new Error('OTC V2 receipt block was reorganized or is unavailable.');
          }
          return receipt;
        }
      }
      await new Promise<void>((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  } catch (error) {
    throw new OwnerTradeV2UnconfirmedError(hash, { cause: error });
  }
  throw new OwnerTradeV2UnconfirmedError(hash, {
    message: 'The transaction was submitted, but COTI confirmation timed out. Check wallet activity before retrying.'
  });
};

const attestOwnerTradeV2CapabilityScope = async (
  binding: OwnerTradeV2CapabilityBinding,
  assertSnapshotCurrent?: () => void
): Promise<void> => {
  const [owner, network] = await Promise.all([
    binding.signer.getAddress(),
    binding.browserProvider.getNetwork()
  ]);
  if (assertSnapshotCurrent) assertSnapshotCurrent();
  else await binding.assertCurrent();
  if (address(owner, 'Connected OTC V2 owner') !== binding.ownerAddress ||
      uint(network.chainId, 'Connected OTC V2 chain') !== binding.chainId) {
    throw new Error('OTC V2 capability account or chain changed.');
  }
};

export const bindOwnerTradeV2MetaMaskCapability = async ({
  signer,
  browserProvider,
  readProvider,
  ownerAddress,
  chainId,
  assertCurrent,
  assertSnapshotCurrent
}: {
  signer: JsonRpcSigner;
  browserProvider: BrowserProvider;
  readProvider?: CotiReadProvider;
  ownerAddress: string;
  chainId: bigint;
  assertCurrent: () => void | Promise<void>;
  assertSnapshotCurrent?: () => void;
}): Promise<OwnerTradeV2MetaMaskCapability> => {
  const candidate = signer as JsonRpcSigner & { privateKey?: unknown; sendUncheckedTransaction?: unknown };
  if (!(browserProvider instanceof BrowserProvider) || !candidate || candidate.provider !== browserProvider ||
      typeof candidate.getAddress !== 'function' || typeof candidate.sendUncheckedTransaction !== 'function' ||
      typeof candidate.getUserOnboardInfo !== 'function' || typeof assertCurrent !== 'function' ||
      (assertSnapshotCurrent !== undefined && typeof assertSnapshotCurrent !== 'function') ||
      'privateKey' in candidate) {
    throw new Error('OTC V2 requires the owner signer from the exact COTI BrowserProvider session.');
  }
  if (readProvider && (typeof readProvider.getNetwork !== 'function' ||
      typeof readProvider.getTransactionReceipt !== 'function')) {
    throw new Error('OTC V2 requires an independent COTI read provider.');
  }
  const binding = Object.freeze({
    assertCurrent,
    assertSnapshotCurrent: assertSnapshotCurrent ?? assertCurrent,
    browserProvider,
    readProvider,
    chainId: uint(chainId, 'Expected OTC V2 chain'),
    ownerAddress: address(ownerAddress, 'Expected OTC V2 owner'),
    signer: candidate
  });
  if (binding.chainId === 0n) throw new Error('Expected OTC V2 chain cannot be zero.');
  if (binding.readProvider) {
    const readNetwork = await binding.readProvider.getNetwork();
    if (uint(readNetwork.chainId, 'Connected OTC V2 read chain') !== binding.chainId) {
      throw new Error('OTC V2 read provider is connected to another chain.');
    }
  }
  await attestOwnerTradeV2CapabilityScope(binding, assertSnapshotCurrent);
  const capability = Object.freeze({}) as OwnerTradeV2MetaMaskCapability;
  CAPABILITIES.set(capability, binding);
  return capability;
};
