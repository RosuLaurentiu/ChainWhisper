import { Interface } from '@coti-io/coti-ethers';
import { describe, expect, it, vi } from 'vitest';
import { createDirectTradeV2Refund } from './directTradeV2Refund';
import type { LinkTradeV2CreationStoredRow } from './linkTradeV2CreationStore';

const mocks = vi.hoisted(() => ({ read: vi.fn(), binding: vi.fn(), wait: vi.fn() }));
vi.mock('./directTradeV2Actions', () => ({ readDirectTradeV2PublicTradeTerms: mocks.read }));
vi.mock('./tradeHistoryV2Chain', () => ({ assertAttestedTradeHistoryV2Deployment: () => {} }));
vi.mock('./ownerTradeV2Capability', () => ({
  getOwnerTradeV2CapabilityBinding: mocks.binding,
  assertOwnerTradeV2CapabilityCurrent: async () => {},
  assertOwnerTradeV2CapabilitySnapshotCurrent: async () => {},
  waitForOwnerTradeV2Receipt: mocks.wait
}));

const owner = `0x${'11'.repeat(20)}`;
const escrow = `0x${'33'.repeat(20)}`;
const hash = (byte: string) => `0x${byte.repeat(32)}`;
const abi = new Interface([
  'function claimSupersededTradeRefund(uint256)',
  'event DirectTradeRefundClaimed(uint256 indexed tradeId,address indexed maker)'
]);

function fixture() {
  let locked = true, hideReceipt = false, didBroadcast = false, loseHash = false;
  let row: LinkTradeV2CreationStoredRow | null = null;
  const store = {
    claim: vi.fn(async (value: LinkTradeV2CreationStoredRow) => { if (row?.activeOwner) throw new Error('Pending'); row = value; }),
    read: vi.fn(async () => row),
    active: vi.fn(async () => row?.activeOwner ? row : null),
    latest: vi.fn(async () => row),
    replace: vi.fn(async (value: LinkTradeV2CreationStoredRow, revision: number) => {
      if (row?.revision !== revision) throw new Error('Journal changed');
      row = value;
    })
  };
  const receipt = { hash: hash('ab'), from: owner, to: escrow, status: 1, blockNumber: 11, blockHash: hash('11'), gasUsed: 50n, gasPrice: 2n,
    logs: [{ address: escrow, transactionHash: hash('ab'), blockNumber: 11, blockHash: hash('11'), removed: false,
      ...abi.encodeEventLog(abi.getEvent('DirectTradeRefundClaimed')!, [7n, owner]) }] };
  const transaction = { hash: receipt.hash, from: owner, to: escrow, chainId: 7_082_400n, data: abi.encodeFunctionData('claimSupersededTradeRefund', [7n]),
    value: 0n, gasLimit: 125n, gasPrice: 2n, nonce: 5 };
  const provider = {
    getBlock: vi.fn(async (number: string | number) => number === 'latest' ? { number: didBroadcast ? 15 : 10, hash: hash('10'), timestamp: 100n, gasLimit: 10000n }
      : number === 10 ? { number, hash: hash('10'), parentHash: hash('09'), transactions: [], prefetchedTransactions: [] }
        : { number, hash: hash('11'), parentHash: hash('10'), transactions: [receipt.hash], prefetchedTransactions: [transaction] }),
    estimateGas: vi.fn(async () => 100n), getFeeData: vi.fn(async () => ({ gasPrice: 2n })), getBalance: vi.fn(async () => 1_000n),
    getTransactionCount: vi.fn(async () => didBroadcast ? 6 : 5), getTransaction: vi.fn(async () => transaction),
    getTransactionReceipt: vi.fn(async () => hideReceipt ? null : receipt)
  };
  const send = vi.fn(async () => {
    expect(row?.activeOwner).toBeTruthy();
    expect(JSON.parse(row!.sealed).record).toMatchObject({ state: 'sending', nonce: 5 });
    didBroadcast = true;
    locked = false;
    if (loseHash) throw new Error('Wallet broadcast acknowledgement was lost');
    return transaction;
  });
  mocks.read.mockImplementation(async () => ({ maker: owner, status: 'superseded', tradeId: '7', offerLocked: locked }));
  mocks.wait.mockImplementation(async () => { if (hideReceipt) throw new Error('Receipt unavailable'); return receipt; });
  mocks.binding.mockReturnValue({ chainId: 7_082_400n, ownerAddress: owner, readProvider: provider, signer: { sendTransaction: send } });
  const input = { ownerAddress: owner, deployment: { protocol: 'direct-v2', chainId: '7082400', contractAddress: escrow, runtimeBytecodeHash: hash('12'),
    finalityLagBlocks: '3', directSupersededRefund: true }, readCapability: {}, store } as unknown as Parameters<typeof createDirectTradeV2Refund>[0];
  return { input, open: () => createDirectTradeV2Refund(input), send, receipt, store, provider, capability: {} as Parameters<ReturnType<typeof createDirectTradeV2Refund>['claim']>[0],
    suppressReceipt: (value: boolean) => { hideReceipt = value; }, loseHash: () => { loseHash = true; } };
}

describe('Direct refund owner flow', () => {
  it('reserves the exact call before send and clears the journal after the maker event and released state', async () => {
    const f = fixture();
    await expect(f.open().claim(f.capability, '7')).resolves.toBeUndefined();
    expect(f.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: escrow, nonce: 5, gasLimit: 125n, value: 0n }));
    expect(await f.open().pending()).toBeNull();
    expect(JSON.parse((await f.store.latest())!.sealed).record).toMatchObject({ state: 'confirmed', feeWei: '100' });
  });

  it('holds a lost receipt across runtime reload and reconciles the same claim without another send', async () => {
    const f = fixture();
    f.suppressReceipt(true);
    await expect(f.open().claim(f.capability, '7')).rejects.toThrow();
    const restarted = f.open();
    expect(await restarted.pending()).toBe('7');
    await expect(restarted.claim(f.capability, '7')).rejects.toThrow(/pending/i);
    await expect(restarted.reconcile(f.capability, '7')).resolves.toBe('pending');
    f.suppressReceipt(false);
    await expect(restarted.reconcile(f.capability, '7')).resolves.toBe('confirmed');
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(await restarted.pending()).toBeNull();
  });

  it('finds a broadcast with no saved hash by the original maker nonce and calldata', async () => {
    const f = fixture();
    f.loseHash();
    await expect(f.open().claim(f.capability, '7')).rejects.toThrow(/uncertain/i);
    expect(JSON.parse((await f.store.latest())!.sealed).record).toMatchObject({ state: 'sending', nonce: 5 });
    await expect(f.open().reconcile(f.capability, '7')).resolves.toBe('confirmed');
    expect(f.provider.getBlock).toHaveBeenCalledWith(11, true);
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('keeps the operation pending when the receipt belongs to a different maker', async () => {
    const f = fixture();
    Object.assign(f.receipt.logs[0], abi.encodeEventLog(abi.getEvent('DirectTradeRefundClaimed')!, [7n, escrow]));
    await expect(f.open().claim(f.capability, '7')).rejects.toThrow(/refund event/i);
    expect(await f.open().pending()).toBe('7');
  });

  it('rejects a stale maker or a wallet with a pending nonce before signing', async () => {
    const f = fixture();
    const flow = f.open();
    mocks.read.mockResolvedValueOnce({ maker: escrow, status: 'superseded', tradeId: '7', offerLocked: true });
    await expect(flow.claim(f.capability, '7')).rejects.toThrow(/no locked refund/i);
    f.provider.getTransactionCount.mockResolvedValueOnce(6).mockResolvedValueOnce(5);
    await expect(flow.claim(f.capability, '7')).rejects.toThrow(/pending transaction/i);
    expect(f.send).not.toHaveBeenCalled();
    expect(await flow.pending()).toBeNull();
  });
});
