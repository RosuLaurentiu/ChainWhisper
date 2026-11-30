import {
  decodeFunctionResult,
  encodeFunctionData,
  type Abi,
  type Address,
  type Hex
} from 'viem';

export interface ContractReader {
  request<T>(method: string, params: readonly unknown[]): Promise<T>;
  readContract(input: {
    address: Address;
    abi: Abi;
    functionName: string;
    args?: readonly unknown[];
  }): Promise<unknown>;
}

export class RpcUnavailableError extends Error {
  constructor() {
    super('RPC request failed.');
  }
}

export class RpcContractRevertedError extends Error {
  constructor() {
    super('Contract call reverted.');
  }
}

const isContractRevert = (value: unknown): boolean => {
  if (!value || typeof value !== 'object') return false;
  const error = value as { code?: unknown; message?: unknown };
  return (
    error.code === 3 ||
    /execution reverted|invalid opcode|panic code/iu.test(String(error.message ?? ''))
  );
};

const isTransientRpcOverload = (value: unknown): boolean => {
  if (!value || typeof value !== 'object') return false;
  const error = value as { code?: unknown; message?: unknown };
  return (
    error.code === -32002 &&
    /endpoint returned too many errors|rate limit|temporarily unavailable/iu.test(
      String(error.message ?? '')
    )
  );
};

const validateRpcUrl = (value: string): string => {
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) {
    throw new Error('RPC URL must use HTTPS.');
  }
  return url.toString();
};

const retryableStatus = (status: number): boolean =>
  status === 408 || status === 425 || status === 429 || status >= 500;

const wait = (delayMs: number): Promise<void> => delayMs === 0
  ? Promise.resolve()
  : new Promise((resolve) => globalThis.setTimeout(resolve, delayMs));

const DEFAULT_MAX_CONCURRENT_CALLS = 4;
const SLOT_POLL_MS = 5;
const SLOT_LEASE_MARGIN_MS = 1_000;

type CallSlot = { expiresAt: number };

export class HttpContractReader implements ContractReader {
  readonly #url: string;
  readonly #fetcher: typeof fetch;
  readonly #timeoutMs: number;
  readonly #maxAttempts: number;
  readonly #retryDelayMs: number;
  readonly #maxConcurrentCalls: number;
  readonly #slotLeaseMs: number;
  readonly #slots = new Set<CallSlot>();
  #requestId = 0;

  constructor(
    url: string,
    fetcher: typeof fetch = fetch,
    timeoutMs = 5_000,
    retryPolicy: Readonly<{
      maxAttempts?: number;
      retryDelayMs?: number;
      maxConcurrentCalls?: number;
    }> = {}
  ) {
    this.#url = validateRpcUrl(url);
    this.#fetcher = fetcher;
    this.#timeoutMs = timeoutMs;
    this.#maxAttempts = retryPolicy.maxAttempts ?? 3;
    this.#retryDelayMs = retryPolicy.retryDelayMs ?? 100;
    this.#maxConcurrentCalls = retryPolicy.maxConcurrentCalls ?? DEFAULT_MAX_CONCURRENT_CALLS;
    if (
      !Number.isSafeInteger(this.#timeoutMs) || this.#timeoutMs < 1_000 || this.#timeoutMs > 120_000 ||
      !Number.isSafeInteger(this.#maxAttempts) || this.#maxAttempts < 1 || this.#maxAttempts > 5 ||
      !Number.isSafeInteger(this.#retryDelayMs) || this.#retryDelayMs < 0 || this.#retryDelayMs > 5_000 ||
      !Number.isSafeInteger(this.#maxConcurrentCalls) ||
      this.#maxConcurrentCalls < 1 || this.#maxConcurrentCalls > 16
    ) throw new Error('RPC reader configuration is invalid.');
    // The longest time one call can hold a slot: each attempt runs to its timeout
    // and each retry waits its full delay. A slot older than this is free again.
    this.#slotLeaseMs =
      this.#maxAttempts * this.#timeoutMs +
      this.#retryDelayMs * (this.#maxAttempts * (this.#maxAttempts - 1) / 2) +
      SLOT_LEASE_MARGIN_MS;
  }

  // A bounded number of calls runs at one time for each reader. A waiting call
  // holds no promise of another call: it checks the slots again on its own
  // timer. A call that never settles (for example a cancelled Worker request)
  // loses its slot when the lease ends, so it cannot block later requests.
  async #acquireSlot(): Promise<CallSlot> {
    for (;;) {
      const now = Date.now();
      for (const held of this.#slots) {
        if (held.expiresAt <= now) this.#slots.delete(held);
      }
      if (this.#slots.size < this.#maxConcurrentCalls) {
        const slot = { expiresAt: now + this.#slotLeaseMs };
        this.#slots.add(slot);
        return slot;
      }
      await new Promise<void>((resolve) => globalThis.setTimeout(resolve, SLOT_POLL_MS));
    }
  }

  async request<T>(method: string, params: readonly unknown[]): Promise<T> {
    const id = ++this.#requestId;
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const execute = async (): Promise<T> => {
      for (let attempt = 1; attempt <= this.#maxAttempts; attempt += 1) {
        const controller = new AbortController();
        const timeout = globalThis.setTimeout(() => controller.abort(), this.#timeoutMs);
        let response: Response;
        try {
          response = await this.#fetcher(this.#url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
            signal: controller.signal
          });
        } catch {
          if (attempt === this.#maxAttempts) throw new RpcUnavailableError();
          await wait(this.#retryDelayMs * attempt);
          continue;
        } finally {
          globalThis.clearTimeout(timeout);
        }
        if (!response.ok) {
          if (retryableStatus(response.status) && attempt < this.#maxAttempts) {
            await wait(this.#retryDelayMs * attempt);
            continue;
          }
          throw new RpcUnavailableError();
        }
        let text: string;
        try {
          text = await response.text();
        } catch {
          if (attempt === this.#maxAttempts) throw new RpcUnavailableError();
          await wait(this.#retryDelayMs * attempt);
          continue;
        }
        if (text.length > 2_000_000) throw new RpcUnavailableError();
        let payload: { error?: unknown; result?: T };
        try {
          payload = JSON.parse(text) as { error?: unknown; result?: T };
        } catch {
          throw new RpcUnavailableError();
        }
        if (payload.error) {
          if (isTransientRpcOverload(payload.error) && attempt < this.#maxAttempts) {
            await wait(this.#retryDelayMs * attempt);
            continue;
          }
          throw method === 'eth_call' && isContractRevert(payload.error)
            ? new RpcContractRevertedError()
            : new RpcUnavailableError();
        }
        if (payload.result === undefined) throw new RpcUnavailableError();
        return payload.result;
      }
      throw new RpcUnavailableError();
    };
    const slot = await this.#acquireSlot();
    try {
      return await execute();
    } finally {
      this.#slots.delete(slot);
    }
  }

  async readContract(input: {
    address: Address;
    abi: Abi;
    functionName: string;
    args?: readonly unknown[];
  }): Promise<unknown> {
    const data = encodeFunctionData({
      abi: input.abi,
      functionName: input.functionName,
      args: input.args ?? []
    });
    const result = await this.request<Hex>('eth_call', [
      { to: input.address, data },
      'latest'
    ]);
    try {
      return decodeFunctionResult({
        abi: input.abi,
        functionName: input.functionName,
        data: result
      });
    } catch {
      throw new RpcUnavailableError();
    }
  }
}
