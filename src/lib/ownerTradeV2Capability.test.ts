import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OwnerTradeV2UnconfirmedError,
  afterOwnerTradeV2Send,
  getOwnerTradeV2ReadRunner,
  getOwnerTradeV2UnconfirmedError,
  readSubmittedTransactionHash,
  sendOwnerTradeV2Transaction,
  waitForOwnerTradeV2Receipt,
  type OwnerTradeV2CapabilityBinding
} from './ownerTradeV2Capability';

// CW-201: a wait that stops after the send is an unconfirmed send; the reason is its cause.
const unconfirmedCause = async (wait: Promise<unknown>): Promise<string> => {
  const error = await wait.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(OwnerTradeV2UnconfirmedError);
  expect((error as OwnerTradeV2UnconfirmedError).message).toContain('Do not send it again');
  return String(((error as OwnerTradeV2UnconfirmedError).cause as Error | undefined)?.message ?? '');
};

describe('owner OTC V2 read runner', () => {
  it('keeps public reads off the browser-wallet signer when a read provider exists', () => {
    const signer = Object.freeze({ label: 'wallet-signer' });
    const readProvider = Object.freeze({ label: 'public-read-provider' });
    const binding = { signer, readProvider } as unknown as OwnerTradeV2CapabilityBinding;

    expect(getOwnerTradeV2ReadRunner(binding)).toBe(readProvider);
  });

  it('retains the signer fallback for isolated legacy test capabilities', () => {
    const signer = Object.freeze({ label: 'wallet-signer' });
    const binding = { signer } as unknown as OwnerTradeV2CapabilityBinding;

    expect(getOwnerTradeV2ReadRunner(binding)).toBe(signer);
  });
});

describe('owner OTC V2 receipt finality', () => {
  afterEach(() => vi.useRealTimers());
  const hash = `0x${'ab'.repeat(32)}`;
  const blockHash = `0x${'cd'.repeat(32)}`;
  const receipt = { blockNumber: 100, blockHash };
  const fixture = () => {
    const send = vi.fn(async (method: string): Promise<unknown> => method === 'eth_blockNumber'
      ? '0x69' : { number: '0x64', hash: blockHash });
    const getTransactionReceipt = vi.fn(async () => receipt);
    const binding = { readProvider: { send, getTransactionReceipt } } as unknown as OwnerTradeV2CapabilityBinding;
    return { binding, send, getTransactionReceipt };
  };

  it('waits until the receipt block is inside the selected safe head', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.send.mockResolvedValueOnce('0x68');
    const result = waitForOwnerTradeV2Receipt(f.binding, hash, { finalityLagBlocks: 5n, pollIntervalMs: 10, timeoutMs: 100 });
    const done = vi.fn();
    void result.then(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10);
    await expect(result).resolves.toBe(receipt);
    expect(f.send).toHaveBeenLastCalledWith('eth_getBlockByNumber', ['0x64', false]);
  });

  it('keeps the default first-receipt behavior for other callers', async () => {
    const f = fixture();
    await expect(waitForOwnerTradeV2Receipt(f.binding, hash)).resolves.toBe(receipt);
    expect(f.send).not.toHaveBeenCalled();
  });

  it('rejects a receipt whose block is no longer canonical', async () => {
    const f = fixture();
    f.send.mockResolvedValueOnce('0x69').mockResolvedValueOnce({ number: '0x64', hash });
    expect(await unconfirmedCause(waitForOwnerTradeV2Receipt(f.binding, hash, { finalityLagBlocks: 5n }))).toMatch(/reorganized/);
  });

  it('stops on a finality read failure without another receipt attempt', async () => {
    const f = fixture();
    f.send.mockRejectedValueOnce(new Error('read stopped'));
    expect(await unconfirmedCause(waitForOwnerTradeV2Receipt(f.binding, hash, { finalityLagBlocks: 5n }))).toBe('read stopped');
    expect(f.getTransactionReceipt).toHaveBeenCalledTimes(1);
  });

  it.each(['0x00', '-1', '0x10000000000000000', null])('rejects invalid finality head %s', async latest => {
    const f = fixture();
    f.send.mockResolvedValueOnce(latest as string);
    expect(await unconfirmedCause(waitForOwnerTradeV2Receipt(f.binding, hash, { finalityLagBlocks: 5n }))).toMatch(/finality head/);
  });

  it('keeps the existing finite timeout when the receipt remains immature', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.send.mockResolvedValue('0x68');
    const result = waitForOwnerTradeV2Receipt(f.binding, hash, { finalityLagBlocks: 5n, pollIntervalMs: 10, timeoutMs: 20 });
    const rejected = expect(result).rejects.toThrow(/confirmation timed out/);
    await vi.advanceTimersByTimeAsync(20);
    await rejected;
    expect(f.getTransactionReceipt).toHaveBeenCalledTimes(1);
    expect(f.send).toHaveBeenCalledTimes(2);
  });

  it.each([-1n, 1n << 64n, 5, '5', null])('rejects invalid depth %s before polling', async depth => {
    const f = fixture();
    await expect(waitForOwnerTradeV2Receipt(f.binding, hash, { finalityLagBlocks: depth as bigint })).rejects.toThrow(/finality/);
    expect(f.getTransactionReceipt).not.toHaveBeenCalled();
  });
});

describe('owner OTC V2 unconfirmed send (CW-201)', () => {
  afterEach(() => vi.useRealTimers());
  const sentHash = `0x${'ab'.repeat(32)}`;
  const hash = sentHash;
  const fixture = () => {
    const send = vi.fn(async (method: string): Promise<unknown> => method === 'eth_blockNumber'
      ? '0x69' : { number: '0x64', hash: `0x${'cd'.repeat(32)}` });
    const getTransactionReceipt = vi.fn(async (): Promise<unknown> => ({ blockNumber: 100, blockHash: `0x${'cd'.repeat(32)}` }));
    const binding = { readProvider: { send, getTransactionReceipt } } as unknown as OwnerTradeV2CapabilityBinding;
    return { binding, send, getTransactionReceipt };
  };

  it('gives the timeout as an unconfirmed send with the hash', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.send.mockResolvedValue('0x68');
    const result = waitForOwnerTradeV2Receipt(f.binding, hash, { finalityLagBlocks: 5n, pollIntervalMs: 10, timeoutMs: 20 })
      .then(() => null, (caught: unknown) => caught);
    await vi.advanceTimersByTimeAsync(20);
    const error = await result;
    expect(error).toBeInstanceOf(OwnerTradeV2UnconfirmedError);
    expect((error as OwnerTradeV2UnconfirmedError).txHash).toBe(hash.toLowerCase());
    expect((error as OwnerTradeV2UnconfirmedError).code).toBe('OTC_V2_TRANSACTION_UNCONFIRMED');
  });

  it('gives a failed receipt read as an unconfirmed send and does not read again', async () => {
    const f = fixture();
    f.getTransactionReceipt.mockReset();
    f.getTransactionReceipt.mockRejectedValueOnce(new Error('HTTP 403'));
    const error = await waitForOwnerTradeV2Receipt(f.binding, hash).then(() => null, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(OwnerTradeV2UnconfirmedError);
    expect((error as OwnerTradeV2UnconfirmedError).txHash).toBe(hash.toLowerCase());
    expect(f.getTransactionReceipt).toHaveBeenCalledTimes(1);
  });

  it('turns a failure after the send into an unconfirmed send that carries the hash', async () => {
    const error = await afterOwnerTradeV2Send({ hash: sentHash.toUpperCase().replace('0X', '0x') }, () => {
      throw new Error('wallet session changed');
    }).then(() => null, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(OwnerTradeV2UnconfirmedError);
    expect((error as OwnerTradeV2UnconfirmedError).txHash).toBe(sentHash);
    expect(((error as OwnerTradeV2UnconfirmedError).cause as Error).message).toBe('wallet session changed');
    await expect(afterOwnerTradeV2Send({ hash: sentHash }, () => 'ok')).resolves.toBe('ok');
  });

  it('keeps an unconfirmed error unchanged and accepts a wallet answer with no hash', async () => {
    const first = new OwnerTradeV2UnconfirmedError(sentHash);
    await expect(afterOwnerTradeV2Send({ hash: 'bad' }, () => { throw first; })).rejects.toBe(first);
    const error = await afterOwnerTradeV2Send(null, () => { throw new Error('x'); }).then(() => null, (caught: unknown) => caught);
    expect((error as OwnerTradeV2UnconfirmedError).txHash).toBeNull();
    expect(readSubmittedTransactionHash({ hash: '0x12' })).toBeNull();
  });

  it('treats a send error that reports a broadcast hash as unconfirmed, and any other send error as failed', async () => {
    const broadcast = Object.assign(new Error('could not read the transaction back'), { info: { sendTransactionHash: sentHash } });
    const error = await sendOwnerTradeV2Transaction(async () => { throw broadcast; }).then(() => null, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(OwnerTradeV2UnconfirmedError);
    expect((error as OwnerTradeV2UnconfirmedError).txHash).toBe(sentHash);
    const rejected = Object.assign(new Error('user rejected'), { code: 4001 });
    await expect(sendOwnerTradeV2Transaction(async () => { throw rejected; })).rejects.toBe(rejected);
    await expect(sendOwnerTradeV2Transaction(async () => 7)).resolves.toBe(7);
  });

  it('finds the unconfirmed error under a wrapping error', () => {
    const inner = new OwnerTradeV2UnconfirmedError(sentHash);
    expect(getOwnerTradeV2UnconfirmedError(Object.assign(new Error('outer'), { cause: inner }))).toBe(inner);
    expect(getOwnerTradeV2UnconfirmedError(new Error('plain'))).toBeNull();
  });
});
