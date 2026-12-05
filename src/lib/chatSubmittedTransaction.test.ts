import { JsonRpcSigner } from '@coti-io/coti-ethers';
import { createLeaseGuardedEip1193Provider, preserveWalletSendRejection } from '../features/wallet/hooks/useSharedWalletSigner';
import { createCotiBrowserProvider } from './appShared';
import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from './appShared';
import {
  CHAT_SEND_HELD_FOR_SUBMITTED_REASON, checkChatWalletStartReceipt, getChatSendHoldReason, isChatMessageTerminal, readChatWalletRecoveryHashes, readChatWalletStartStatus,
  reconcileChatWalletRecovery, rememberPendingChatMessage, requireNoPendingChatMessage, submitChatMessageToWallet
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

it.each(['direct', 'group'] as const)('uses the saved %s sequence to find the right outgoing receipt candidate', kind => {
  const thread = kind === 'direct' ? `direct:${blockHash}` : scope.thread;
  const selected = { ...scope, thread };
  const key = `chainwhisper:chat-message-pending:v1:${scope.chainId}:${scope.contractAddress}:${scope.ownerAddress}:${thread}:wallet-start`;
  vi.stubGlobal('window', {
    localStorage: { length: 1, key: () => key, getItem: (address: string) => address === key ? JSON.stringify(['2', '3', hash]) : null }
  });
  const message = (direction: ChatMessage['direction'], finality: 'finalized' | 'confirmed', transactionHash: string, senderSequence = '3') =>
    ({ id: transactionHash, text: 'fixture', direction, [kind === 'direct' ? 'directV2' : 'groupV2']: {
      chainId: '7082400', contractAddress: scope.contractAddress, conversationId: blockHash, groupId: '1',
      finality, transactionHash, epoch: '2', senderSequence
    } } as ChatMessage);
  try {
    const incoming = message('incoming', 'finalized', blockHash);
    const newMessage = message('outgoing', 'finalized', blockHash, '4');
    const recent = message('outgoing', 'confirmed', hash);
    const match = message('outgoing', 'finalized', hash);
    expect(readChatWalletRecoveryHashes(selected, [match, newMessage, incoming])).toEqual([hash]);
    expect(readChatWalletRecoveryHashes(selected, [recent, newMessage, incoming])).toEqual([hash]);
    expect(readChatWalletRecoveryHashes(selected, [newMessage, incoming])).toEqual([]);
    expect(readChatWalletRecoveryHashes({ ...selected, chainId: 1n }, [match])).toEqual([]);
  } finally { vi.unstubAllGlobals(); }
});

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

it('holds a hashless wallet request across retries until the exact sender sequence advances', async () => {
  const rows = new Map<string, string>();
  const storage = {
    get length() { return rows.size; }, key: (index: number) => Array.from(rows.keys())[index] ?? null,
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => rows.set(key, value), removeItem: (key: string) => rows.delete(key)
  };
  vi.stubGlobal('window', {
    localStorage: storage, navigator: { locks: { request: async (_key: string, _options: object,
      run: (lock: object | null) => Promise<unknown>) => run({}) } }
  });
  const sendUncheckedTransaction = vi.fn<() => Promise<string>>();
  sendUncheckedTransaction.mockRejectedValueOnce(Object.assign(new Error('wallet transport disconnected'), { code: 4900 }));
  sendUncheckedTransaction.mockResolvedValue(hash);
  const readNextSequenceAt = vi.fn(async () => 4n);
  const getBlock = vi.fn(async () => ({ hash: blockHash }));
  const reader = {
    getBlockNumber: async () => 15, getBlock, getTransaction: async () => null,
    waitForTransaction: async () => null
  };
  const request = { to: scope.contractAddress, data: '0x12345678', value: 3n };
  const intent = { scope, epoch: 3n, senderSequence: 4n, readNextSequenceAt };
  const send = (senderSequence = 4n) =>
    submitChatMessageToWallet({ sendUncheckedTransaction }, request, reader, false, { ...intent, senderSequence });
  const expectedHold = 'The wallet did not return a transaction hash for your previous message.';
  try {
    await expect(send()).rejects.toMatchObject({
      name: 'ChatWalletResponseUnknownError', message: expect.stringContaining(expectedHold)
    });
    expect([...rows.values()][0]).toMatch(/^\["3","4","0x[0-9a-f]{64}"\]$/);
    await expect(send()).rejects.toThrow(expectedHold);
    expect(sendUncheckedTransaction).toHaveBeenCalledTimes(1);
    await expect(send(5n)).rejects.toThrow(expectedHold);
    expect(readNextSequenceAt).toHaveBeenCalledWith(3n, 10);
    readNextSequenceAt.mockResolvedValue(5n);
    getBlock.mockResolvedValueOnce({ hash: blockHash }).mockResolvedValueOnce({ hash });
    await expect(send(5n)).rejects.toThrow(expectedHold);
    expect(sendUncheckedTransaction).toHaveBeenCalledTimes(1);
    const submitted = await send(5n);
    expect(submitted.hash).toBe(hash);
    expect([...rows.keys()]).toHaveLength(1);
    expect([...rows.keys()][0]?.endsWith(hash)).toBe(true);
    await expect(send(5n)).rejects.toThrow('waiting for COTI confirmation');
    expect(sendUncheckedTransaction).toHaveBeenCalledTimes(2);
    submitted.clearPending?.();
    expect(rows.size).toBe(0);

    sendUncheckedTransaction.mockRejectedValueOnce({ code: 'ACTION_REJECTED', info: { error: { code: 4001 } } });
    await expect(send(5n)).rejects.toMatchObject({ code: 'ACTION_REJECTED' });
    expect(rows.size).toBe(0);
    const walletRequest = vi.fn(async ({ method }: { method: string }) => {
      if (method === 'eth_chainId') return `0x${scope.chainId.toString(16)}`;
      throw new Error(`Unexpected wallet request: ${method}`);
    });
    const guardedProvider = createLeaseGuardedEip1193Provider({ request: walletRequest }, () => {
      throw new Error('Owner wallet session changed before submission');
    }, () => {});
    const browserProvider = preserveWalletSendRejection(await createCotiBrowserProvider(guardedProvider));
    try {
      const signer = new JsonRpcSigner(browserProvider, scope.ownerAddress);
      signer.disableAutoOnboard();
      await expect(submitChatMessageToWallet(signer, { ...request, gasLimit: 30_000n }, reader, false, intent))
        .rejects.toThrow('Owner wallet session changed before submission');
      expect(walletRequest.mock.calls).not.toContainEqual([expect.objectContaining({ method: 'eth_sendTransaction' })]);
      expect(rows.size).toBe(0);
    } finally { browserProvider.destroy(); }

    sendUncheckedTransaction.mockRejectedValueOnce(new Error('Owner wallet session changed before submission'));
    await expect(send(5n)).rejects.toThrow(expectedHold);
    expect([...rows.values()][0]).toMatch(/^\["3","5","0x[0-9a-f]{64}"\]$/);
    expect([...rows.values()][0]).not.toContain(request.data);
    expect(readChatWalletStartStatus(scope)).toBe('checkable');

    const tx = {
      chainId: scope.chainId, hash, to: scope.contractAddress, from: scope.ownerAddress,
      nonce: 42, blockNumber: 10, blockHash, data: request.data, value: request.value
    };
    const receipt = { hash, from: tx.from, to: tx.to, blockNumber: 10, blockHash, status: 1 };
    const proof = {
      ...reader, getTransaction: async () => tx, getTransactionReceipt: async () => receipt,
      getBlock: async () => ({ hash: blockHash, transactions: [hash] })
    };
    const beforeRecovery = sendUncheckedTransaction.mock.calls.length;
    await expect(checkChatWalletStartReceipt(scope, hash, {
      ...proof, getTransaction: async () => ({ ...tx, data: '0x12345679' })
    }, () => {})).resolves.toBe('different');
    await expect(checkChatWalletStartReceipt(scope, hash, {
      ...proof, getTransaction: async () => ({ ...tx, value: 4n })
    }, () => {})).resolves.toBe('different');
    await expect(checkChatWalletStartReceipt(scope, hash, {
      ...proof, getTransaction: async () => ({ ...tx, chainId: 1n })
    }, () => {})).resolves.toBe('different');
    await expect(checkChatWalletStartReceipt(scope, hash, {
      ...proof, getBlock: async () => ({ hash, transactions: [hash] })
    }, () => {})).resolves.toBe('pending');
    await expect(checkChatWalletStartReceipt(scope, hash, {
      ...proof, getBlock: async () => ({ hash: blockHash, transactions: [] })
    }, () => {})).resolves.toBe('pending');
    await expect(checkChatWalletStartReceipt(scope, hash, {
      ...proof, getBlockNumber: async () => 14
    }, () => {})).resolves.toBe('pending');
    expect(rows.size).toBe(1);
    await expect(checkChatWalletStartReceipt(scope, hash, {
      ...proof, getTransactionReceipt: async () => ({ ...receipt, status: 0 })
    }, () => {})).resolves.toBe('pending');
    expect(rows.size).toBe(1);
    const current = vi.fn().mockImplementationOnce(() => undefined).mockImplementationOnce(() => {
      throw new Error('Wallet changed while checking');
    });
    await expect(checkChatWalletStartReceipt(scope, hash, proof, current)).rejects.toThrow('Wallet changed');
    expect(rows.size).toBe(1);
    await expect(checkChatWalletStartReceipt(scope, hash, proof, () => {})).resolves.toBe('confirmed');
    expect(rows.size).toBe(0);
    expect(sendUncheckedTransaction).toHaveBeenCalledTimes(beforeRecovery);

    sendUncheckedTransaction.mockRejectedValueOnce(new Error('Wallet closed'));
    await expect(send(5n)).rejects.toThrow(expectedHold);
    const sameEpoch = async () => 3n;
    const sendWithNewEpoch = (readCurrentEpochAt: () => Promise<bigint>) =>
      submitChatMessageToWallet({ sendUncheckedTransaction }, request, reader, false, {
        ...intent, epoch: 4n, senderSequence: 1n, readCurrentEpochAt
      });
    await expect(sendWithNewEpoch(sameEpoch)).rejects.toThrow(expectedHold);
    const next = await sendWithNewEpoch(async () => 4n);
    expect(next.hash).toBe(hash);
    next.clearPending?.();
    expect(rows.size).toBe(0);
  } finally { vi.unstubAllGlobals(); }
});


it('recovers a mature replacement by its exact saved Chat intent when the original nonce was never observed', async () => {
  const rows = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      get length() { return rows.size; }, key: (index: number) => Array.from(rows.keys())[index] ?? null,
      getItem: (key: string) => rows.get(key) ?? null,
      setItem: (key: string, value: string) => rows.set(key, value), removeItem: (key: string) => rows.delete(key)
    },
    navigator: { locks: { request: async (_key: string, _options: object,
      run: (lock: object | null) => Promise<unknown>) => run({}) } }
  });
  try {
    const request = { to: scope.contractAddress, data: '0x12345678', value: 3n };
    const replacement = `0x${'55'.repeat(32)}`;
    const reader = {
      getBlockNumber: async () => 15, getBlock: async () => ({ hash: blockHash, transactions: [replacement] }),
      getTransaction: async () => null, waitForTransaction: async () => null
    };
    const signer = { sendUncheckedTransaction: vi.fn(async () => hash) };
    await submitChatMessageToWallet(signer, request, reader, false, {
      scope, epoch: 3n, senderSequence: 4n, readNextSequenceAt: async () => 4n
    });
    expect(readChatWalletStartStatus(scope)).toBe('checkable');
    const tx = { ...request, hash: replacement, chainId: scope.chainId, from: scope.ownerAddress,
      nonce: 42, blockNumber: 10, blockHash };
    const receipt = { hash: replacement, from: tx.from, to: tx.to, blockNumber: tx.blockNumber, blockHash, status: 1 };
    const proof = { ...reader, getTransaction: async () => tx, getTransactionReceipt: async () => receipt };
    await expect(checkChatWalletStartReceipt(scope, replacement, {
      ...proof, getTransaction: async () => ({ ...tx, data: '0x12345679' })
    }, () => {})).resolves.toBe('different');
    await expect(checkChatWalletStartReceipt(scope, replacement, {
      ...proof, getTransactionReceipt: async () => ({ ...receipt, status: 0 })
    }, () => {})).resolves.toBe('pending');
    await expect(checkChatWalletStartReceipt(scope, replacement, {
      ...proof, getBlockNumber: async () => 14
    }, () => {})).resolves.toBe('pending');
    expect(rows.size).toBe(1);
    expect([...rows.values()].join('')).not.toContain(request.data);
    await expect(checkChatWalletStartReceipt(scope, replacement, proof, () => {})).resolves.toBe('confirmed');
    expect(rows.size).toBe(0);
    expect(signer.sendUncheckedTransaction).toHaveBeenCalledOnce();

    rememberPendingChatMessage(scope, { txHash: replacement, nonce: 42 });
    const otherScope = { ...scope, thread: 'group:2' };
    await expect(checkChatWalletStartReceipt(otherScope, replacement, proof, () => {})).resolves.toBe('no-record');
    expect(readChatWalletStartStatus(scope)).toBe('checkable');
    await expect(checkChatWalletStartReceipt(scope, replacement, proof, () => {})).resolves.toBe('confirmed');
    expect(rows.size).toBe(0);
  } finally { vi.unstubAllGlobals(); }
});

it.each(['direct:original', 'group:42'])('settles only the original %s message after conversation navigation', async thread => {
  const rows = new Map<string, string>();
  const storage = {
    get length() { return rows.size; }, key: (index: number) => Array.from(rows.keys())[index] ?? null,
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => rows.set(key, value), removeItem: (key: string) => rows.delete(key)
  };
  vi.stubGlobal('window', { localStorage: storage });
  try {
    const originalScope = { ...scope, thread };
    const nextThread = 'group:43';
    const submitted = { txHash: hash, direction: 'outgoing', deliveryState: 'submitted' } as const;
    const confirmed = { ...submitted, deliveryState: 'sent' } as const;
    const other = { ...submitted, txHash: blockHash };
    let activeThread = thread;
    let sameWallet = true;
    const clear = rememberPendingChatMessage(originalScope, { txHash: hash });
    rememberPendingChatMessage({ ...scope, thread: nextThread }, { txHash: blockHash });
    const applied = vi.fn();
    const recover = reconcileChatWalletRecovery(originalScope, async () => {
      await Promise.resolve();
      clear();
      return 'confirmed';
    }, () => sameWallet, isCleared => {
      applied(activeThread, [submitted, confirmed, other].map(message =>
        isCleared(message)));
    });
    activeThread = nextThread;
    await expect(recover).resolves.toBe('confirmed');
    expect(applied).toHaveBeenCalledExactlyOnceWith(nextThread, [true, false, false]);
    expect(rows.size).toBe(1);

    const clearAfterWalletSwitch = rememberPendingChatMessage(originalScope, { txHash: hash });
    const second = reconcileChatWalletRecovery(originalScope, async () => {
      await Promise.resolve();
      clearAfterWalletSwitch();
      return 'confirmed';
    }, () => sameWallet, applied);
    sameWallet = false;
    await expect(second).resolves.toBe('confirmed');
    expect(applied).toHaveBeenCalledOnce();
    expect(rows.size).toBe(1);
  } finally { vi.unstubAllGlobals(); }
});
