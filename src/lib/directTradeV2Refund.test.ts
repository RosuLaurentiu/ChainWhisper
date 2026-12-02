import { Interface } from '@coti-io/coti-ethers';
import { describe, expect, it, vi } from 'vitest';
import { createDirectTradeV2Refund } from './directTradeV2Refund';
import type { LinkTradeV2CreationStoredRow } from './linkTradeV2CreationStore';

const mocks = vi.hoisted(() => ({ read: vi.fn(), privateTerms: vi.fn(), decrypt: vi.fn(), binding: vi.fn(), wait: vi.fn() }));
vi.mock('./directTradeV2Actions', () => ({ readDirectTradeV2PublicTradeTerms: mocks.read, readDirectTradeV2TradeTerms: mocks.privateTerms }));
vi.mock('./privateUint256', async (importOriginal) => ({ ...(await importOriginal<typeof import('./privateUint256')>()), decryptPrivateUint256Output: mocks.decrypt }));
vi.mock('./tradeHistoryV2Chain', () => ({ assertAttestedTradeHistoryV2Deployment: () => {} }));
vi.mock('./ownerTradeV2Capability', () => ({
  getOwnerTradeV2CapabilityBinding: mocks.binding,
  assertOwnerTradeV2CapabilityCurrent: async () => {},
  assertOwnerTradeV2CapabilitySnapshotCurrent: async () => {},
  waitForOwnerTradeV2Receipt: mocks.wait
}));

const owner = `0x${'11'.repeat(20)}`;
const escrow = `0x${'33'.repeat(20)}`;
const token = `0x${'55'.repeat(20)}`;
const hash = (byte: string) => `0x${byte.repeat(32)}`;
const abi = new Interface([
  'function claimSupersededTradeRefund(uint256)',
  'event DirectTradeRefundClaimed(uint256 indexed tradeId,address indexed maker)',
  'event NativeCreditRecorded(address indexed recipient,uint256 amount)'
]);
const publicToken = new Interface(['event Transfer(address indexed from,address indexed to,uint256 value)']);
const privateToken = new Interface(['event Transfer(address indexed from,address indexed to,(uint256 ciphertextHigh,uint256 ciphertextLow) senderValue,(uint256 ciphertextHigh,uint256 ciphertextLow) receiverValue)']);

function fixture(assetType: 'erc20' | 'private-erc20' | 'native' = 'erc20') {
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
  const privateAsset = assetType === 'private-erc20';
  const addLog = (address: string, index: number, event: ReturnType<Interface['encodeEventLog']>) => ({
    address, index, transactionHash: hash('ab'), blockNumber: 11, blockHash: hash('11'), removed: false, ...event
  });
  const payout = privateAsset ? privateToken.encodeEventLog(privateToken.getEvent('Transfer')!, [escrow, owner, [11n, 12n], [13n, 14n]])
    : publicToken.encodeEventLog(publicToken.getEvent('Transfer')!, [escrow, owner, 70000n]);
  const receipt = { hash: hash('ab'), from: owner, to: escrow, status: 1, blockNumber: 11, blockHash: hash('11'), gasUsed: 50n, gasPrice: 2n,
    logs: [addLog(escrow, 0, abi.encodeEventLog(abi.getEvent('DirectTradeRefundClaimed')!, [7n, owner])),
      ...(assetType === 'native' ? [] : [addLog(token, 1, payout)])] };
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
  mocks.read.mockImplementation(async () => ({ maker: owner, status: 'superseded', tradeId: '7', offerLocked: locked,
    offerAsset: { assetType, token }, offerAmount: privateAsset ? undefined : '70000' }));
  mocks.privateTerms.mockResolvedValue({ offerAmount: '70000' });
  mocks.decrypt.mockReturnValue(70000n);
  const privateCapability = vi.fn(async () => ({}));
  mocks.wait.mockImplementation(async () => { if (hideReceipt) throw new Error('Receipt unavailable'); return receipt; });
  mocks.binding.mockReturnValue({ chainId: 7_082_400n, ownerAddress: owner, readProvider: provider, signer: { sendTransaction: send } });
  const input = { ownerAddress: owner, deployment: { protocol: 'direct-v2', chainId: '7082400', contractAddress: escrow, runtimeBytecodeHash: hash('12'),
    finalityLagBlocks: '3', directSupersededRefund: true }, readCapability: {}, store, getPrivateCapability: privateCapability } as unknown as Parameters<typeof createDirectTradeV2Refund>[0];
  return { input, open: () => createDirectTradeV2Refund(input), send, receipt, store, provider, capability: {} as Parameters<ReturnType<typeof createDirectTradeV2Refund>['claim']>[0],
    addLog, privateCapability, suppressReceipt: (value: boolean) => { hideReceipt = value; }, loseHash: () => { loseHash = true; } };
}

describe('Direct refund owner flow', () => {
  it('reserves the exact call before send and clears the journal after the maker event, exact transfer and released state', async () => {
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

  it('holds a public refund until the canonical token transfer matches the locked amount', async () => {
    const f = fixture();
    const [transfer] = f.receipt.logs.splice(1, 1);
    await expect(f.open().claim(f.capability, '7')).rejects.toThrow(/refund transfer/i);
    Object.assign(transfer, publicToken.encodeEventLog(publicToken.getEvent('Transfer')!, [escrow, owner, 69999n]));
    f.receipt.logs.push(transfer);
    await expect(f.open().reconcile(f.capability, '7')).rejects.toThrow(/refund amount/i);
    expect(await f.open().pending()).toBe('7');
    Object.assign(transfer, publicToken.encodeEventLog(publicToken.getEvent('Transfer')!, [escrow, owner, 70000n]));
    await expect(f.open().reconcile(f.capability, '7')).resolves.toBe('confirmed');
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.privateCapability).not.toHaveBeenCalled();
  });

  it('checks private maker terms and the receiver transfer amount on reconciliation', async () => {
    const f = fixture('private-erc20');
    mocks.decrypt.mockReturnValueOnce(69999n);
    await expect(f.open().claim(f.capability, '7')).rejects.toThrow(/refund amount/i);
    expect(await f.open().pending()).toBe('7');
    await expect(f.open().reconcile(f.capability, '7')).resolves.toBe('confirmed');
    expect(mocks.privateTerms).toHaveBeenCalledWith(expect.objectContaining({ tradeId: '7', decryptPrivateAmounts: true }));
    expect(f.privateCapability).toHaveBeenCalledTimes(2);
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('accepts an exact native maker credit and holds a different amount', async () => {
    const f = fixture('native');
    const credit = f.addLog(escrow, 1, abi.encodeEventLog(abi.getEvent('NativeCreditRecorded')!, [owner, 69999n]));
    f.receipt.logs.push(credit);
    await expect(f.open().claim(f.capability, '7')).rejects.toThrow(/native refund credit/i);
    Object.assign(credit, abi.encodeEventLog(abi.getEvent('NativeCreditRecorded')!, [owner, 70000n]));
    await expect(f.open().reconcile(f.capability, '7')).resolves.toBe('confirmed');
    expect(f.send).toHaveBeenCalledTimes(1);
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
