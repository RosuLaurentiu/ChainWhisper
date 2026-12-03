import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from './appShared';
import { createChatImageRetention } from './chatImageRetention';
import { ChatImageConfirmError, confirmChatImageUpload } from './imagePull';

vi.mock('./imagePull', async (importOriginal) => ({
  ...await importOriginal<typeof import('./imagePull')>(),
  confirmChatImageUpload: vi.fn(),
  parseImageTag: (text: string) => text.startsWith('[img:') ? { blobId: text.slice(5, 41) } : null
}));

const wallet = '0x' + '1'.repeat(40);
const contract = '0x' + '2'.repeat(40);
const txHash = '0x' + '3'.repeat(64);
const directThread = '0x' + '4'.repeat(64);
const walletKey = '81'.repeat(16);
const token = '56'.repeat(32);
const blobId = '12345678-abcd-40ef-9234-567890abcdef';
const imageKey = '36'.repeat(32);
const text = `[img:${blobId}|${imageKey}:${'62'.repeat(12)}|12|image/png]`;

const setupStorage = () => {
  const rows = new Map<string, string>();
  const localStorage = {
    get length() { return rows.size; }, key: (i: number) => [...rows.keys()][i] ?? null,
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => { rows.set(key, value); },
    removeItem: (key: string) => { rows.delete(key); }
  };
  vi.stubGlobal('window', { localStorage });
  return rows;
};

const buildCase = (kind: 'direct' | 'group') => {
  const thread = kind === 'direct' ? directThread : '7';
  const scope = { chainId: '7082400', contractAddress: contract, kind, ownerAddress: wallet, thread };
  const identity = {
    contentState: 'available', chainId: scope.chainId, contractAddress: scope.contractAddress, messageId: '1',
    epoch: '3', senderSequence: '4', nonce: '0x' + '5'.repeat(24), transactionHash: txHash,
    blockNumber: '10', blockHash: '0x' + '6'.repeat(64), logIndex: 0, finality: 'finalized'
  } as const;
  const message: ChatMessage = {
    id: 'outgoing-image', direction: 'outgoing', text,
    ...(kind === 'direct'
      ? { directV2: { ...identity, protocol: 'direct-v2', conversationId: thread } }
      : { groupV2: { ...identity, protocol: 'group-v2', groupId: thread, membershipRevision: '1' } })
  };
  return { scope, message };
};

describe('chat attachment retention recovery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it.each(['direct', 'group'] as const)('recovers the exact finalized %s attachment after interruption', async kind => {
    const rows = setupStorage();
    const { scope, message } = buildCase(kind);
    const prior = createChatImageRetention(scope, walletKey, () => true);
    const finish = await prior.remember(blobId, token);
    const serialized = JSON.stringify([...rows]);
    for (const secret of [walletKey, token, blobId, imageKey, text]) expect(serialized).not.toContain(secret);
    await prior.resume([message]);
    expect(confirmChatImageUpload).not.toHaveBeenCalled();
    finish(false);
    expect(rows.size).toBe(1);

    await createChatImageRetention({ ...scope, contractAddress: wallet }, walletKey, () => true).resume([message]);
    await createChatImageRetention(scope, walletKey, () => true).resume([{ ...message, direction: 'incoming' }]);
    await expect(createChatImageRetention(scope, walletKey, () => false).resume([message])).rejects.toThrow('changed');
    expect(confirmChatImageUpload).not.toHaveBeenCalled();

    await createChatImageRetention(scope, walletKey, () => true).resume([message]);
    expect(confirmChatImageUpload).toHaveBeenCalledExactlyOnceWith(blobId, txHash, token);
    expect(rows.size).toBe(0);
  });

  it('retries confirmation without re-uploading and discards expired pending records', async () => {
    const rows = setupStorage();
    const { scope, message } = buildCase('group');
    const owner = createChatImageRetention(scope, walletKey, () => true);
    let time = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => time);
    try {
      const finish = await owner.remember(blobId, token);
      finish(false);
      vi.mocked(confirmChatImageUpload).mockRejectedValueOnce(new Error('Network delayed.'));
      await expect(owner.resume([message])).resolves.toBe(true);
      await expect(owner.resume([message])).resolves.toBe(true);
      expect(confirmChatImageUpload).toHaveBeenCalledTimes(1);
      expect(rows.size).toBe(1);
      time += 15_000;
      await expect(owner.resume([message])).resolves.toBe(false);
      expect(confirmChatImageUpload).toHaveBeenCalledTimes(2);
      expect(rows.size).toBe(0);
      (await owner.remember(blobId, token))(false);
      time += 30 * 60_000;
      await owner.resume([message]);
      expect(confirmChatImageUpload).toHaveBeenCalledTimes(2);
      expect(rows.size).toBe(0);
    } finally { clock.mockRestore(); }
  });
  it('stops after the server rejects an exact retention confirmation', async () => {
    const rows = setupStorage();
    const { scope, message } = buildCase('direct');
    const owner = createChatImageRetention(scope, walletKey, () => true);
    (await owner.remember(blobId, token))(false);
    vi.mocked(confirmChatImageUpload).mockRejectedValueOnce(new ChatImageConfirmError('Rejected token', {
      retryable: false, reason: 'rejected', status: 403
    }));
    await owner.resume([message]);
    expect(rows.size).toBe(0);
    await owner.resume([message]);
    expect(confirmChatImageUpload).toHaveBeenCalledOnce();
  });

  it('keeps an unreadable or failed record and makes no confirmation with a different wallet key', async () => {
    const rows = setupStorage();
    const { scope, message } = buildCase('direct');
    const finish = await createChatImageRetention(scope, walletKey, () => true).remember(blobId, token);
    finish(false);
    await createChatImageRetention(scope, '95'.repeat(16), () => true).resume([message]);
    expect(confirmChatImageUpload).not.toHaveBeenCalled();
    expect(rows.size).toBe(1);
  });
});
