import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { API_ROUTES } from '../src/openapi';

const origin = 'https://chainwhisper.chat';
const quoteLimiter = { limit: async () => ({ success: true }) };

// No test in this file reaches a network: the global fetch is replaced.
const stubFetch = () => {
  const fetcher = vi.fn(async (_input: unknown, _init?: unknown): Promise<Response> => {
    throw new TypeError('network is off in tests');
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
};

describe('ChainWhisper API Worker entry', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps status and mainnet routes working when the testnet manifests fail validation', async () => {
    const fetcher = stubFetch();
    const env = {
      COTI_RPC_URL: 'https://mainnet-rpc.invalid/rpc',
      CARBON_API_BASE_URL: 'https://carbon.invalid/v1/coti',
      CHAINWHISPER_TESTNET_RPC_URL: 'https://testnet-rpc.invalid/rpc',
      CHAINWHISPER_TESTNET_CANDIDATE_MANIFEST_JSON: '{"not":"a reviewed manifest"',
      CHAINWHISPER_TESTNET_PRIVATE_LIQUIDITY_ANALYTICS_MANIFEST_JSON: '{}',
      QUOTE_RATE_LIMITER: quoteLimiter
    };
    const get = async (path: string) => worker.fetch(new Request(`${origin}${path}`), env);

    // The mainnet RPC is unreachable here, so the status body reports not ready.
    // The route itself answers with its normal body and does not throw.
    const status = await get(API_ROUTES.status.path);
    expect(status.status).toBe(503);
    expect(await status.json()).toMatchObject({
      service: 'chainwhisper-api',
      ready: false,
      issueCode: 'rpc-unavailable'
    });
    expect(fetcher).toHaveBeenCalled();
    for (const [input] of fetcher.mock.calls) {
      expect(String(input)).toBe('https://mainnet-rpc.invalid/rpc');
    }

    const capabilities = await get(API_ROUTES.capabilities.path);
    expect(capabilities.status).toBe(200);
    expect((await capabilities.json()).operations).toMatchObject({
      testnetRegistryV2: [],
      testnetPrivateLiquidityV2: [],
      testnetPrivateLiquidityAnalytics: []
    });
    expect((await get(API_ROUTES.catalog.path)).status).toBe(200);

    const expected = [
      [API_ROUTES.testnetRegistryV2.path, 'testnet_registry_unavailable'],
      [API_ROUTES.privateLiquidityPair.path, 'testnet_candidate_unavailable'],
      [
        `${API_ROUTES.privateLiquidityDailyPrices.path}?pairKey=0x${'12'.repeat(32)}`,
        'testnet_analytics_unavailable'
      ]
    ] as const;
    for (const [path, code] of expected) {
      const response = await get(path);
      expect(response.status, path).toBe(503);
      expect(await response.json(), path).toMatchObject({ error: { code } });
    }
  });

  it('turns off only the testnet routes when the testnet RPC URL is not valid', async () => {
    stubFetch();
    const env = {
      COTI_RPC_URL: 'https://mainnet-rpc.invalid/rpc',
      CHAINWHISPER_TESTNET_RPC_URL: 'http://testnet-rpc.invalid/rpc',
      CHAINWHISPER_TESTNET_CANDIDATE_MANIFEST_JSON: '{}',
      QUOTE_RATE_LIMITER: quoteLimiter
    };
    const capabilities = await worker.fetch(
      new Request(`${origin}${API_ROUTES.capabilities.path}`),
      env
    );
    expect(capabilities.status).toBe(200);
    const registry = await worker.fetch(
      new Request(`${origin}${API_ROUTES.testnetRegistryV2.path}`),
      env
    );
    expect(registry.status).toBe(503);
    expect(await registry.json()).toMatchObject({
      error: { code: 'testnet_registry_unavailable' }
    });
  });

  it('applies the optional read limiter binding to upstream GET routes', async () => {
    const fetcher = stubFetch();
    const readLimiter = { limit: vi.fn(async () => ({ success: false })) };
    const env = {
      COTI_RPC_URL: 'https://mainnet-rpc-limited.invalid/rpc',
      QUOTE_RATE_LIMITER: quoteLimiter,
      READ_RATE_LIMITER: readLimiter
    };
    const response = await worker.fetch(
      new Request(`${origin}${API_ROUTES.orders.path}`, {
        headers: { 'cf-connecting-ip': '203.0.113.9' }
      }),
      env
    );
    expect(response.status).toBe(429);
    expect(readLimiter.limit).toHaveBeenCalledWith({ key: '203.0.113.9' });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
