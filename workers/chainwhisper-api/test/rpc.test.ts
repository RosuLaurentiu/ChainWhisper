import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseAbi } from 'viem';
import {
  HttpContractReader,
  RpcContractRevertedError,
  RpcUnavailableError
} from '../src/rpc';

const abi = parseAbi(['function value() view returns (uint256)']);
const address = '0x1111111111111111111111111111111111111111';

describe('Worker JSON-RPC classification', () => {
  it('distinguishes contract reverts from upstream failures', async () => {
    const reverted = new HttpContractReader(
      'https://rpc.example',
      (async () => Response.json({
        jsonrpc: '2.0',
        id: 1,
        error: { code: 3, message: 'execution reverted', data: '0xd69b5379' }
      })) as typeof fetch
    );
    await expect(reverted.readContract({
      address,
      abi,
      functionName: 'value'
    })).rejects.toBeInstanceOf(RpcContractRevertedError);

    const unavailable = new HttpContractReader(
      'https://rpc.example',
      (async () => new Response('upstream unavailable', { status: 503 })) as typeof fetch
    );
    await expect(unavailable.readContract({
      address,
      abi,
      functionName: 'value'
    })).rejects.toBeInstanceOf(RpcUnavailableError);
  });

  it('keeps reads inside the call limit and retries only transient transport statuses', async () => {
    const calls: Array<{ id: number; method: string }> = [];
    let active = 0;
    let maximumActive = 0;
    let firstAttempt = true;
    const reader = new HttpContractReader(
      'https://rpc.example',
      (async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { id: number; method: string };
        calls.push({ id: body.id, method: body.method });
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        await Promise.resolve();
        active -= 1;
        if (firstAttempt) {
          firstAttempt = false;
          return new Response('busy', { status: 503 });
        }
        return Response.json({ jsonrpc: '2.0', id: body.id, result: '0x1' });
      }) as typeof fetch,
      5_000,
      { maxAttempts: 2, retryDelayMs: 0, maxConcurrentCalls: 1 }
    );

    await expect(Promise.all([
      reader.request('eth_chainId', []),
      reader.request('eth_blockNumber', [])
    ])).resolves.toEqual(['0x1', '0x1']);
    expect(maximumActive).toBe(1);
    expect(calls).toEqual([
      { id: 1, method: 'eth_chainId' },
      { id: 1, method: 'eth_chainId' },
      { id: 2, method: 'eth_blockNumber' }
    ]);
  });

  it('does not retry deterministic JSON-RPC errors or contract reverts', async () => {
    let unavailableCalls = 0;
    const unavailable = new HttpContractReader(
      'https://rpc.example',
      (async () => {
        unavailableCalls += 1;
        return Response.json({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32602, message: 'invalid params' }
        });
      }) as typeof fetch,
      5_000,
      { maxAttempts: 3, retryDelayMs: 0 }
    );
    await expect(unavailable.request('eth_getCode', [])).rejects.toBeInstanceOf(RpcUnavailableError);
    expect(unavailableCalls).toBe(1);

    let revertCalls = 0;
    const reverted = new HttpContractReader(
      'https://rpc.example',
      (async () => {
        revertCalls += 1;
        return Response.json({
          jsonrpc: '2.0',
          id: 1,
          error: { code: 3, message: 'execution reverted' }
        });
      }) as typeof fetch,
      5_000,
      { maxAttempts: 3, retryDelayMs: 0 }
    );
    await expect(reverted.request('eth_call', [])).rejects.toBeInstanceOf(RpcContractRevertedError);
    expect(revertCalls).toBe(1);
  });

  it('retries only the explicit COTI transient-overload JSON-RPC response', async () => {
    let calls = 0;
    const reader = new HttpContractReader(
      'https://rpc.example',
      (async (_input, init) => {
        calls += 1;
        const body = JSON.parse(String(init?.body)) as { id: number };
        return calls === 1
          ? Response.json({
              jsonrpc: '2.0',
              id: body.id,
              error: {
                code: -32002,
                message: 'RPC endpoint returned too many errors, retrying soon.'
              }
            })
          : Response.json({ jsonrpc: '2.0', id: body.id, result: '0x1' });
      }) as typeof fetch,
      5_000,
      { maxAttempts: 2, retryDelayMs: 0 }
    );

    await expect(reader.request('eth_blockNumber', [])).resolves.toBe('0x1');
    expect(calls).toBe(2);
  });
});

describe('Worker JSON-RPC call slots', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  type Held = { method: string; answer: () => void };

  // Calls with the method 'held' stay open until the test answers them.
  const heldFetcher = (held: Held[]): typeof fetch =>
    (async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      const result = Response.json({ jsonrpc: '2.0', id: body.id, result: body.method });
      if (body.method !== 'held') return result;
      return new Promise<Response>((resolve) => {
        held.push({ method: body.method, answer: () => resolve(result) });
      });
    }) as typeof fetch;

  const settleWithin = <T>(promise: Promise<T>, timeoutMs: number): Promise<T | 'still waiting'> =>
    Promise.race([
      promise,
      new Promise<'still waiting'>((resolve) => setTimeout(() => resolve('still waiting'), timeoutMs))
    ]);

  it('does not make a second caller wait for the full batch of the first caller', async () => {
    const held: Held[] = [];
    const reader = new HttpContractReader('https://rpc.example', heldFetcher(held));

    const firstCaller = Promise.all([
      reader.request('held', []),
      reader.request('held', []),
      reader.request('held', [])
    ]);
    const secondCaller = reader.request('eth_blockNumber', []);

    await expect(settleWithin(secondCaller, 500)).resolves.toBe('eth_blockNumber');
    expect(held).toHaveLength(3);

    for (const call of held) call.answer();
    await expect(firstCaller).resolves.toEqual(['held', 'held', 'held']);
  });

  it('runs at most the configured number of calls at one time', async () => {
    const held: Held[] = [];
    const reader = new HttpContractReader(
      'https://rpc.example',
      heldFetcher(held),
      5_000,
      { maxConcurrentCalls: 2 }
    );

    const calls = Promise.all([1, 2, 3, 4, 5].map(() => reader.request('held', [])));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(held).toHaveLength(2);

    held[0]!.answer();
    await vi.waitFor(() => expect(held).toHaveLength(3));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(held).toHaveLength(3);

    for (let index = 1; index < 5; index += 1) {
      await vi.waitFor(() => expect(held.length).toBeGreaterThan(index));
      held[index]!.answer();
    }
    await expect(calls).resolves.toEqual(['held', 'held', 'held', 'held', 'held']);
  });

  it('frees the slot of a failed call for the next request', async () => {
    let calls = 0;
    const reader = new HttpContractReader(
      'https://rpc.example',
      (async (_input, init) => {
        calls += 1;
        if (calls === 1) throw new TypeError('connection reset');
        const body = JSON.parse(String(init?.body)) as { id: number };
        return Response.json({ jsonrpc: '2.0', id: body.id, result: '0x1' });
      }) as typeof fetch,
      5_000,
      { maxAttempts: 1, maxConcurrentCalls: 1 }
    );

    await expect(reader.request('eth_chainId', [])).rejects.toBeInstanceOf(RpcUnavailableError);
    await expect(settleWithin(reader.request('eth_chainId', []), 500)).resolves.toBe('0x1');
  });

  it('does not let a call that never settles block a later request', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const reader = new HttpContractReader(
      'https://rpc.example',
      (async (_input, init) => {
        calls += 1;
        // The first call models a cancelled Worker request: its fetch never
        // settles and its abort signal has no effect.
        if (calls === 1) return new Promise<Response>(() => undefined);
        const body = JSON.parse(String(init?.body)) as { id: number };
        return Response.json({ jsonrpc: '2.0', id: body.id, result: '0x2' });
      }) as typeof fetch,
      1_000,
      { maxAttempts: 1, maxConcurrentCalls: 1 }
    );

    void reader.request('eth_chainId', []).catch(() => undefined);
    let laterResult: unknown = 'still waiting';
    void reader.request('eth_blockNumber', []).then((result) => {
      laterResult = result;
    });

    // The only slot is held while its lease is valid.
    await vi.advanceTimersByTimeAsync(1_500);
    expect(laterResult).toBe('still waiting');
    expect(calls).toBe(1);

    // Lease: one attempt of 1 000 ms plus the 1 000 ms margin.
    await vi.advanceTimersByTimeAsync(600);
    expect(laterResult).toBe('0x2');
    expect(calls).toBe(2);
  });
});
