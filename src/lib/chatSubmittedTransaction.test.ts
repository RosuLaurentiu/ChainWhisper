import { describe, expect, it, vi } from 'vitest';
import {
  CHAT_SEND_HELD_FOR_SUBMITTED_REASON, getChatSendHoldReason, isChatMessageTerminal,
  rememberPendingChatMessage, requireNoPendingChatMessage
} from './chatSubmittedTransaction';

describe('getChatSendHoldReason', () => {
  it('holds a conversation only while it has a submitted outgoing message', () => {
    expect(getChatSendHoldReason([
      { direction: 'incoming' },
      { direction: 'outgoing', deliveryState: 'submitted' }
    ])).toBe(CHAT_SEND_HELD_FOR_SUBMITTED_REASON);
  });

  it.each(['pending', 'sent', 'failed', undefined] as const)('does not hold for outgoing state %s', (deliveryState) => {
    expect(getChatSendHoldReason([{ direction: 'outgoing', deliveryState }])).toBeNull();
  });

  it('does not hold an empty conversation or one with only incoming messages', () => {
    expect(getChatSendHoldReason([])).toBeNull();
    expect(getChatSendHoldReason([{ direction: 'incoming', deliveryState: 'submitted' }])).toBeNull();
  });
});

const scope = {
  chainId: 7082400n, contractAddress: `0x${'11'.repeat(20)}`, ownerAddress: `0x${'22'.repeat(20)}`, thread: 'group:1'
};
const hash = `0x${'33'.repeat(32)}`;
const blockHash = `0x${'44'.repeat(32)}`;

it('retains the original hash across sessions and unrelated release, thread and wallet scopes', async () => {
  const rows = new Map<string, string>();
  vi.stubGlobal('window', { localStorage: {
    get length() { return rows.size; }, key: (index: number) => Array.from(rows.keys())[index] ?? null,
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => rows.set(key, value), removeItem: (key: string) => rows.delete(key)
  } });
  try {
    rememberPendingChatMessage(scope, { txHash: hash, nonce: 42 });
    expect([...rows.values()]).toEqual(['42']);
    const pending = vi.fn(async () => false);
    await expect(requireNoPendingChatMessage({ ...scope, chainId: 1n }, pending)).resolves.toBeUndefined();
    await expect(requireNoPendingChatMessage({ ...scope, thread: 'group:2' }, pending)).resolves.toBeUndefined();
    await expect(requireNoPendingChatMessage({ ...scope, contractAddress: scope.ownerAddress }, pending)).resolves.toBeUndefined();
    await expect(requireNoPendingChatMessage({ ...scope, ownerAddress: scope.contractAddress }, pending)).resolves.toBeUndefined();
    expect(pending).not.toHaveBeenCalled();
    await expect(requireNoPendingChatMessage(scope, pending)).rejects.toThrow(CHAT_SEND_HELD_FOR_SUBMITTED_REASON);
    expect(pending).toHaveBeenCalledWith({ hash, nonce: 42 });
    await expect(requireNoPendingChatMessage(scope, async () => { throw Error('RPC unavailable'); }))
      .rejects.toThrow(CHAT_SEND_HELD_FOR_SUBMITTED_REASON);
    expect(rows.size).toBe(1);
    await requireNoPendingChatMessage(scope, async () => true);
    expect(rows.size).toBe(0);

    const lookupNonce = vi.fn(async () => 42);
    const clear = rememberPendingChatMessage(scope, { txHash: hash, lookupNonce });
    expect([...rows.values()]).toEqual(['']);
    await Promise.resolve();
    expect([...rows.values()]).toEqual(['42']);
    clear();
    expect(rows.size).toBe(0);

    const clearBeforeLookup = rememberPendingChatMessage(scope, { txHash: hash, lookupNonce });
    clearBeforeLookup();
    await Promise.resolve();
    expect(rows.size).toBe(0);
  } finally { vi.unstubAllGlobals(); }
});

it('accepts a mature canonical original receipt and holds on wrong payer, young receipt or reorg', async () => {
  const receipt = { hash, blockHash, blockNumber: 10, from: scope.ownerAddress, to: scope.contractAddress, status: 1 };
  const reader = { getBlockNumber: async () => 15, getBlock: async () => ({ hash: blockHash }),
    getTransactionCount: async () => 43, getTransactionReceipt: async () => receipt };
  await expect(isChatMessageTerminal(reader, scope, { hash })).resolves.toBe(true);
  await expect(isChatMessageTerminal({ ...reader, getTransactionReceipt: async () => ({ ...receipt, status: 0 }) }, scope, { hash })).resolves.toBe(true);
  await expect(isChatMessageTerminal({ ...reader, getBlockNumber: async () => 14 }, scope, { hash })).resolves.toBe(false);
  await expect(isChatMessageTerminal({ ...reader, getBlock: async () => ({ hash }) }, scope, { hash })).resolves.toBe(false);
  await expect(isChatMessageTerminal({ ...reader, getTransactionReceipt: async () => ({ ...receipt, from: scope.contractAddress }) }, scope, { hash })).resolves.toBe(false);
});

it('clears a replaced hash only when its wallet nonce was consumed on a stable mature block', async () => {
  const reader = { getBlockNumber: async () => 15, getBlock: vi.fn(async () => ({ hash: blockHash })),
    getTransactionCount: vi.fn(async () => 43), getTransactionReceipt: async () => null };
  await expect(isChatMessageTerminal(reader, scope, { hash })).resolves.toBe(false);
  const lookup = { hash, from: scope.ownerAddress, to: scope.contractAddress, nonce: 42 };
  await expect(isChatMessageTerminal({ ...reader, getTransaction: async () => lookup }, scope, { hash })).resolves.toBe(true);
  await expect(isChatMessageTerminal({ ...reader, getTransaction: async () => ({ ...lookup, from: scope.contractAddress }) }, scope, { hash })).resolves.toBe(false);
  await expect(isChatMessageTerminal(reader, scope, { hash, nonce: 43 })).resolves.toBe(false);
  await expect(isChatMessageTerminal(reader, scope, { hash, nonce: 42 })).resolves.toBe(true);
  expect(reader.getTransactionCount).toHaveBeenCalledWith(scope.ownerAddress, 10);
  reader.getBlock.mockResolvedValueOnce({ hash: blockHash }).mockResolvedValueOnce({ hash });
  await expect(isChatMessageTerminal(reader, scope, { hash, nonce: 42 })).resolves.toBe(false);
});
