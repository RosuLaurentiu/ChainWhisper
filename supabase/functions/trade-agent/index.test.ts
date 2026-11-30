import { privateKeyToAccount } from 'npm:viem@2.48.2/accounts';
import { buildTradeAgentRecoveryMessage } from './payment-v2.ts';
import { getClientRateLimitKey } from '../_shared/client-rate-key.ts';

const quoteSecret = 'endpoint-quote-secret-used-only-for-tests-1234567890';
const payerAccount = privateKeyToAccount(`0x${'22'.repeat(32)}`);
const paymentTxHash = `0x${'33'.repeat(32)}`;
// Not a real provider key. Every provider request in this file goes to a mocked fetch.
const providerTestKey = 'provider-key-used-only-for-tests';

Deno.env.set('SUPABASE_URL', 'http://mock-supabase');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'mock-service-role-key');
Deno.env.set('TRADE_AGENT_QUOTE_SECRET', quoteSecret);
Deno.env.set('TRADE_AGENT_RATE_LIMIT_SECRET', 'endpoint-rate-limit-secret-used-only-for-tests-1234567890');
Deno.env.set('COTI_RPC_URL', 'http://mock-rpc');
Deno.env.set('CARBON_WISP_USD_RATE_URL', 'http://mock-carbon');
Deno.env.set('OPENAI_API_KEY', providerTestKey);

const {
  getForwardedClientIp,
  handleTradeAgentHttpRequest,
  resetTradeAgentRuntimeStateForTests
} = await import('./index.ts');

function assert(condition: unknown, message = 'Assertion failed'): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const invoke = async (
  body: Record<string, unknown>,
  headers: Record<string, string> = { 'x-forwarded-for': '203.0.113.10' }
): Promise<{ body: Record<string, unknown>; status: number }> => {
  const response = await handleTradeAgentHttpRequest(new Request('http://localhost/trade-agent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body)
  }));
  return {
    body: await response.json() as Record<string, unknown>,
    status: response.status
  };
};

Deno.test('endpoint serves estimate, quote, cached run, recovery, and rejects a legacy row', async () => {
  resetTradeAgentRuntimeStateForTests();
  const originalFetch = globalThis.fetch;
  let carbonFetchCount = 0;
  let paymentRow: Record<string, unknown> | null = null;
  globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('http://mock-carbon')) {
      carbonFetchCount += 1;
      return Promise.resolve(Response.json({ data: { USD: 0.01 } }));
    }
    if (url.startsWith('http://mock-supabase/rest/v1/rpc/claim_trade_agent_request')) {
      return Promise.resolve(Response.json([{
        allowed: true,
        global_count: 1,
        reason: 'allowed',
        retry_after_seconds: 3_600,
        user_count: 1
      }]));
    }
    if (url.startsWith('http://mock-supabase/rest/v1/rpc/claim_trade_agent_payment')) {
      if (paymentRow?.attempt_count === 3) {
        paymentRow = { ...paymentRow, status: 'terminal' };
        return Promise.resolve(Response.json([]));
      }
      throw new Error('Unexpected payment claim in endpoint state test.');
    }
    if (url.startsWith('http://mock-supabase/rest/v1/trade_agent_payments')) {
      return Promise.resolve(Response.json(paymentRow));
    }
    throw new Error(`Unexpected test fetch: ${url}`);
  };

  try {
    const action = 'find_price';
    const prompt = 'I want to buy 1 WISP with COTI.';
    const context = {
      selectedPair: {
        buyToken: { symbol: 'WISP' },
        sellToken: { symbol: 'COTI' },
        mode: 'buy'
      }
    };
    const estimate = await invoke({ kind: 'estimate', action, prompt: '', context: {} });
    assert(estimate.status === 200);
    assert(typeof estimate.body.feeAmountWei === 'string');
    assert(BigInt(String(estimate.body.feeAmountWei)) % 1_000_000n === 0n);
    assert(!('requestId' in estimate.body));

    const priceOnlyQuote = await invoke({
      kind: 'quote',
      action,
      context,
      payerAddress: payerAccount.address,
      prompt: 'Compare current price references for WISP and COTI for a buy request.'
    });
    assert(priceOnlyQuote.status === 200, JSON.stringify(priceOnlyQuote.body));
    assert(typeof priceOnlyQuote.body.quoteToken === 'string');

    const quote = await invoke({
      kind: 'quote',
      action,
      context,
      payerAddress: payerAccount.address,
      prompt
    });
    assert(quote.status === 200, JSON.stringify(quote.body));
    assert(typeof quote.body.quoteToken === 'string');
    assert(typeof quote.body.authorizationMessage === 'string');
    const payerSignature = await payerAccount.signMessage({
      message: String(quote.body.authorizationMessage)
    });

    paymentRow = {
      action_type: action,
      attempt_count: 1,
      completed_at: new Date().toISOString(),
      fee_amount_wei: quote.body.feeAmountWei,
      fee_recipient: String(quote.body.feeRecipient).toLowerCase(),
      fee_token_address: String(quote.body.feeTokenAddress).toLowerCase(),
      id: 1,
      payer_address: payerAccount.address.toLowerCase(),
      payment_tx_hash: paymentTxHash,
      quote_expires_at: quote.body.expiresAt,
      quote_issued_at: quote.body.issuedAt,
      request_hash: quote.body.requestHash,
      request_id: quote.body.requestId,
      response_expires_at: new Date(Date.now() + 60_000).toISOString(),
      response_json: { answer: 'Cached answer.', warnings: [], actions: [] },
      status: 'completed',
      updated_at: new Date().toISOString()
    };

    const runBody = {
      kind: 'run',
      action,
      context,
      payerAddress: payerAccount.address,
      payerSignature,
      paymentTxHash,
      prompt,
      quoteToken: quote.body.quoteToken,
      requestHash: quote.body.requestHash,
      requestId: quote.body.requestId
    };
    const run = await invoke(runBody);
    assert(run.status === 200, JSON.stringify(run.body));
    assert(run.body.status === 'completed');
    assert((run.body.response as { answer?: unknown }).answer === 'Cached answer.');

    const signedAt = new Date().toISOString();
    const recoveryMessage = buildTradeAgentRecoveryMessage({
      payerAddress: payerAccount.address,
      requestId: String(quote.body.requestId),
      signedAt
    });
    const signature = await payerAccount.signMessage({ message: recoveryMessage });
    const recovered = await invoke({
      kind: 'recover',
      payerAddress: payerAccount.address,
      requestId: quote.body.requestId,
      signedAt,
      signature
    });
    assert(recovered.status === 200, JSON.stringify(recovered.body));
    assert(recovered.body.status === 'completed');

    const completedPaymentRow = paymentRow;
    paymentRow = {
      ...completedPaymentRow,
      status: 'pending',
      updated_at: new Date().toISOString()
    };
    const processing = await invoke(runBody);
    assert(processing.status === 202, JSON.stringify(processing.body));
    assert(processing.body.status === 'processing');

    paymentRow = {
      ...completedPaymentRow,
      attempt_count: 1,
      next_attempt_at: new Date(Date.now() + 30_000).toISOString(),
      response_json: null,
      status: 'failed'
    };
    const backingOff = await invoke(runBody);
    assert(backingOff.status === 202, JSON.stringify(backingOff.body));
    assert(backingOff.body.status === 'processing');

    paymentRow = {
      ...completedPaymentRow,
      attempt_count: 3,
      response_json: null,
      status: 'failed'
    };
    const exhausted = await invoke(runBody);
    assert(exhausted.status === 409, JSON.stringify(exhausted.body));

    paymentRow = {
      ...completedPaymentRow,
      attempt_count: 1,
      next_attempt_at: null,
      response_json: null,
      status: 'failed'
    };
    const retryable = await invoke({
      kind: 'recover',
      payerAddress: payerAccount.address,
      requestId: quote.body.requestId,
      signedAt,
      signature
    });
    assert(retryable.status === 200, JSON.stringify(retryable.body));
    assert(retryable.body.status === 'retryable');

    paymentRow = {
      ...completedPaymentRow,
      response_expires_at: new Date(Date.now() - 1_000).toISOString()
    };
    const expired = await invoke({
      kind: 'recover',
      payerAddress: payerAccount.address,
      requestId: quote.body.requestId,
      signedAt,
      signature
    });
    assert(expired.status === 410, JSON.stringify(expired.body));

    paymentRow = { ...completedPaymentRow, request_hash: null };
    const legacy = await invoke(runBody);
    assert(legacy.status === 409, JSON.stringify(legacy.body));
    assert(carbonFetchCount === 1, `Expected one shared Carbon request, received ${carbonFetchCount}.`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test('paid Trade Agent routes fail closed when admission cannot identify the client', async () => {
  const response = await invoke(
    { kind: 'estimate', action: 'find_price', prompt: '', context: {} },
    {}
  );
  assert(response.status === 503, JSON.stringify(response.body));
});

Deno.test('admission identity uses the validated right-most forwarded hop', () => {
  const request = new Request('http://localhost/trade-agent', {
    headers: { 'x-forwarded-for': '198.51.100.44, 203.0.113.10' }
  });
  assert(getForwardedClientIp(request) === '203.0.113.10');
});

Deno.test('Trade Agent admission rejects capacity exhaustion before Carbon work', async () => {
  resetTradeAgentRuntimeStateForTests();
  const originalFetch = globalThis.fetch;
  let carbonFetchCount = 0;
  globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('http://mock-supabase/rest/v1/rpc/claim_trade_agent_request')) {
      return Promise.resolve(Response.json([{
        allowed: false,
        global_count: 5_000,
        reason: 'global_limit',
        retry_after_seconds: 900,
        user_count: 1
      }]));
    }
    if (url.startsWith('http://mock-carbon')) {
      carbonFetchCount += 1;
      return Promise.resolve(Response.json({ data: { USD: 0.01 } }));
    }
    throw new Error(`Unexpected test fetch: ${url}`);
  };

  try {
    const response = await invoke({ kind: 'estimate', action: 'find_price', prompt: '', context: {} });
    assert(response.status === 429, JSON.stringify(response.body));
    assert(carbonFetchCount === 0, 'Capacity rejection must happen before Carbon work.');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test('repeated unconfirmed payment checks reuse bounded negative RPC state', async () => {
  resetTradeAgentRuntimeStateForTests();
  const originalFetch = globalThis.fetch;
  let chainIdCalls = 0;
  let receiptCalls = 0;
  globalThis.fetch = async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('http://mock-carbon')) {
      return Response.json({ data: { USD: 0.01 } });
    }
    if (url.startsWith('http://mock-supabase/rest/v1/rpc/claim_trade_agent_request')) {
      return Response.json([{
        allowed: true,
        global_count: 1,
        reason: 'allowed',
        retry_after_seconds: 3_600,
        user_count: 1
      }]);
    }
    if (url.startsWith('http://mock-supabase/rest/v1/trade_agent_payments')) {
      return Response.json(null);
    }
    if (url.startsWith('http://mock-rpc')) {
      const rawBody = typeof init?.body === 'string'
        ? init.body
        : input instanceof Request
        ? await input.clone().text()
        : '';
      const rpc = JSON.parse(rawBody) as { method?: string };
      if (rpc.method === 'eth_chainId') {
        chainIdCalls += 1;
        return Response.json({ jsonrpc: '2.0', id: 1, result: '0x282b34' });
      }
      if (rpc.method === 'eth_getTransactionReceipt') {
        receiptCalls += 1;
        return Response.json({ jsonrpc: '2.0', id: 1, result: null });
      }
    }
    throw new Error(`Unexpected test fetch: ${url}`);
  };

  try {
    const action = 'find_price';
    const prompt = 'I want to buy 1 WISP with COTI.';
    const context = {
      selectedPair: {
        buyToken: { symbol: 'WISP' },
        sellToken: { symbol: 'COTI' },
        mode: 'buy'
      }
    };
    const quote = await invoke({
      kind: 'quote',
      action,
      context,
      payerAddress: payerAccount.address,
      prompt
    });
    assert(quote.status === 200, JSON.stringify(quote.body));
    const payerSignature = await payerAccount.signMessage({
      message: String(quote.body.authorizationMessage)
    });
    const runBody = {
      kind: 'run',
      action,
      context,
      payerAddress: payerAccount.address,
      payerSignature,
      paymentTxHash,
      prompt,
      quoteToken: quote.body.quoteToken,
      requestHash: quote.body.requestHash,
      requestId: quote.body.requestId
    };

    const first = await invoke(runBody);
    const second = await invoke(runBody);
    assert(first.status === 402, JSON.stringify(first.body));
    assert(second.status === 402, JSON.stringify(second.body));
    assert(chainIdCalls === 1, `Expected one chain-id request, received ${chainIdCalls}.`);
    assert(receiptCalls === 1, `Expected one receipt request, received ${receiptCalls}.`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test('client rate key keeps the full IPv4 address and uses the /64 prefix for IPv6', () => {
  const cases: Array<[string, string | null]> = [
    // IPv4: the full address.
    ['203.0.113.10', '203.0.113.10'],
    ['0.0.0.0', '0.0.0.0'],
    ['255.255.255.255', '255.255.255.255'],
    // Full IPv6: the first four groups.
    ['2001:0db8:85a3:0000:0000:8a2e:0370:7334', '2001:db8:85a3:0::/64'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    // Compressed IPv6: `::` is expanded before the prefix is taken.
    ['2001:DB8:85A3::8A2E:370:7334', '2001:db8:85a3:0::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['2001:db8:1:2::', '2001:db8:1:2::/64'],
    ['2001:db8:1::2:3:4:5', '2001:db8:1:0::/64'],
    ['fe80::1', 'fe80:0:0:0::/64'],
    ['1::', '1:0:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['::', '0:0:0:0::/64'],
    ['1:2:3:4:5:6:198.51.100.7', '1:2:3:4::/64'],
    ['64:ff9b::203.0.113.10', '64:ff9b:0:0::/64'],
    // IPv4-mapped IPv6: the IPv4 address.
    ['::ffff:203.0.113.10', '203.0.113.10'],
    ['::FFFF:cb00:710a', '203.0.113.10'],
    ['0:0:0:0:0:ffff:203.0.113.10', '203.0.113.10'],
    ['0000:0000:0000:0000:0000:ffff:cb00:710a', '203.0.113.10'],
    // Bad input.
    ['', null],
    ['unknown', null],
    ['203.0.113', null],
    ['203.0.113.10.5', null],
    ['203.0.113.256', null],
    ['203.0.113.010', null],
    ['203.0.113.-1', null],
    [' 203.0.113.10', null],
    ['203.0.113.10:443', null],
    ['2001:db8', null],
    ['2001:db8:::1', null],
    ['1::2::3', null],
    ['1:2:3:4:5:6:7:8:9', null],
    ['1:2:3:4:5:6:7::8', null],
    ['1:2:3:4:5:6:7:198.51.100.7', null],
    [':1:2:3:4:5:6:7', null],
    ['1:2:3:4:5:6:7:', null],
    ['12345::1', null],
    ['gggg::1', null],
    ['[::1]', null],
    ['fe80::1%eth0', null],
    ['::ffff:203.0.113.256', null],
    ['198.51.100.7::1', null],
    ['1'.repeat(46), null]
  ];
  for (const [address, expected] of cases) {
    const actual = getClientRateLimitKey(address);
    assert(actual === expected, `${JSON.stringify(address)}: expected ${expected}, received ${actual}`);
  }
});

Deno.test('admission identity is one key for a whole IPv6 /64 and the full address for IPv4', () => {
  const keyFor = (forwardedFor: string): string =>
    getForwardedClientIp(new Request('http://localhost/trade-agent', {
      headers: { 'x-forwarded-for': forwardedFor }
    }));
  assert(keyFor('2001:db8:85a3:1::1') === '2001:db8:85a3:1::/64');
  assert(keyFor('2001:db8:85a3:1::1') === keyFor('198.51.100.44, 2001:DB8:85A3:1:FFFF:FFFF:FFFF:FFFF'));
  assert(keyFor('2001:db8:85a3:1::1') !== keyFor('2001:db8:85a3:2::1'));
  assert(keyFor('::ffff:203.0.113.10') === keyFor('203.0.113.10'));
  assert(keyFor('203.0.113.10') !== keyFor('203.0.113.11'));
  assert(keyFor('not-an-address') === '');
});

Deno.test('an oversized request body gets 413 before admission or any other work', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    throw new Error(`Unexpected test fetch: ${url}`);
  };
  try {
    const oversized = JSON.stringify({
      kind: 'estimate',
      action: 'find_price',
      prompt: 'x'.repeat(70 * 1024),
      context: {}
    });
    for (const headers of [
      { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      // A declared length above the cap is refused before the body is read.
      {
        'content-type': 'application/json',
        'content-length': String(new TextEncoder().encode(oversized).byteLength),
        'x-forwarded-for': '203.0.113.10'
      }
    ] as Record<string, string>[]) {
      const response = await handleTradeAgentHttpRequest(new Request('http://localhost/trade-agent', {
        method: 'POST',
        headers,
        body: oversized
      }));
      const body = await response.json() as Record<string, unknown>;
      assert(response.status === 413, `${response.status} ${JSON.stringify(body)}`);
      assert(body.error === 'Trade Agent request is too large.');
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test('prompt and context length limits apply before the secret and link scans', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('http://mock-supabase/rest/v1/rpc/claim_trade_agent_request')) {
      return Promise.resolve(Response.json([{
        allowed: true,
        global_count: 1,
        reason: 'allowed',
        retry_after_seconds: 3_600,
        user_count: 1
      }]));
    }
    throw new Error(`Unexpected test fetch: ${url}`);
  };
  try {
    // Each request also holds material that the scans reject. The length error shows that the
    // length check ran first.
    const secretHex = `0x${'ab'.repeat(32)}`;
    const longPrompt = await invoke({
      kind: 'estimate',
      action: 'find_price',
      prompt: `private key ${secretHex} ${'x'.repeat(4_001)}`,
      context: {}
    });
    assert(longPrompt.status === 400, JSON.stringify(longPrompt.body));
    assert(longPrompt.body.error === 'Prompt is too long.', JSON.stringify(longPrompt.body));

    const largeContext = await invoke({
      kind: 'estimate',
      action: 'find_price',
      prompt: '',
      context: { privateKey: secretHex, notes: 'x'.repeat(14_001) }
    });
    assert(largeContext.status === 400, JSON.stringify(largeContext.body));
    assert(largeContext.body.error === 'Trade Agent context is too large.', JSON.stringify(largeContext.body));

    // Within the limits the scans still reject the same material.
    const scanned = await invoke({
      kind: 'estimate',
      action: 'find_price',
      prompt: `private key ${secretHex}`,
      context: {}
    });
    assert(scanned.status === 400, JSON.stringify(scanned.body));
    assert(
      scanned.body.error === 'Remove wallet secrets and private order links before using Trade Agent.',
      JSON.stringify(scanned.body)
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const PROVIDER_URL = 'https://api.openai.com/v1/responses';

const topicForAddress = (address: string): string =>
  `0x${address.toLowerCase().replace(/^0x/u, '').padStart(64, '0')}`;

// In-memory stand-in for the services behind a paid run: admission, the payment table with its
// claim-token fence, the claim RPC, the COTI receipt RPC and the AI provider. Any other request
// fails the test, so no real service can be reached.
const installPaidPathBackend = (providerReply: () => Response) => {
  const state = {
    blockTimestampHex: '0x0',
    claimCalls: 0,
    insertCalls: 0,
    providerRequests: [] as Array<{ authorization: string; body: string }>,
    receipt: null as Record<string, unknown> | null,
    row: null as Record<string, unknown> | null
  };
  let reply = providerReply;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const rawBody = typeof init?.body === 'string'
      ? init.body
      : input instanceof Request
      ? await input.clone().text()
      : '';
    if (url.startsWith('http://mock-carbon')) {
      return Response.json({ data: { USD: 0.01 } });
    }
    if (url.startsWith('http://mock-supabase/rest/v1/rpc/claim_trade_agent_request')) {
      return Response.json([{
        allowed: true,
        global_count: 1,
        reason: 'allowed',
        retry_after_seconds: 3_600,
        user_count: 1
      }]);
    }
    if (url.startsWith('http://mock-supabase/rest/v1/rpc/claim_trade_agent_payment')) {
      // Follows claim_trade_agent_payment for a failed row whose backoff has ended.
      state.claimCalls += 1;
      const args = JSON.parse(rawBody) as { p_claim_token?: string; p_payment_id?: number };
      const row = state.row;
      const nextAttemptAt = Date.parse(String(row?.next_attempt_at ?? ''));
      if (
        !row || row.id !== args.p_payment_id || row.status !== 'failed' ||
        Number(row.attempt_count) >= 3 ||
        (Number.isFinite(nextAttemptAt) && nextAttemptAt > Date.now())
      ) {
        return Response.json([]);
      }
      state.row = {
        ...row,
        attempt_count: Number(row.attempt_count) + 1,
        claim_token: args.p_claim_token,
        error_message: null,
        lease_expires_at: new Date(Date.now() + 120_000).toISOString(),
        next_attempt_at: null,
        status: 'pending',
        updated_at: new Date().toISOString()
      };
      return Response.json([state.row]);
    }
    if (url.startsWith('http://mock-supabase/rest/v1/trade_agent_payments')) {
      const params = new URL(url).searchParams;
      const row = state.row;
      if (method === 'GET') {
        const found = row && (
          params.get('request_id') === `eq.${row.request_id}` ||
          params.get('payment_tx_hash') === `eq.${row.payment_tx_hash}`
        );
        return Response.json(found ? row : null);
      }
      if (method === 'POST') {
        state.insertCalls += 1;
        if (row) {
          return Response.json({ code: '23505', message: 'duplicate key value' }, { status: 409 });
        }
        state.row = { id: 1, ...JSON.parse(rawBody) as Record<string, unknown> };
        return Response.json(state.row, { status: 201 });
      }
      if (method === 'PATCH') {
        // The write is accepted only for the current claim: same id, pending, same claim token
        // and a live lease. This is the filter that the function sends.
        const leaseFloor = (params.get('lease_expires_at') ?? '').replace(/^gt\./u, '');
        const fenced = row &&
          params.get('id') === `eq.${row.id}` &&
          params.get('status') === `eq.${row.status}` &&
          params.get('claim_token') === `eq.${row.claim_token}` &&
          String(row.lease_expires_at) > leaseFloor;
        if (!row || !fenced) {
          return Response.json(
            { code: 'PGRST116', details: 'The result contains 0 rows', hint: null, message: 'No rows' },
            { status: 406 }
          );
        }
        state.row = { ...row, ...JSON.parse(rawBody) as Record<string, unknown> };
        return Response.json({ id: row.id, status: state.row.status });
      }
    }
    if (url.startsWith('http://mock-rpc')) {
      const rpc = JSON.parse(rawBody) as { method?: string };
      if (rpc.method === 'eth_chainId') {
        return Response.json({ jsonrpc: '2.0', id: 1, result: '0x282b34' });
      }
      if (rpc.method === 'eth_getTransactionReceipt') {
        return Response.json({ jsonrpc: '2.0', id: 1, result: state.receipt });
      }
      if (rpc.method === 'eth_getBlockByNumber') {
        return Response.json({ jsonrpc: '2.0', id: 1, result: { timestamp: state.blockTimestampHex } });
      }
    }
    if (url === PROVIDER_URL) {
      state.providerRequests.push({
        authorization: new Headers(init?.headers).get('authorization') ?? '',
        body: rawBody
      });
      return reply();
    }
    throw new Error(`Unexpected test fetch: ${method} ${url}`);
  };
  return {
    // Read through a function, so that an earlier assertion does not narrow the value type.
    counts: () => ({
      claimCalls: state.claimCalls,
      insertCalls: state.insertCalls,
      providerRequests: state.providerRequests.length
    }),
    restore: () => {
      globalThis.fetch = originalFetch;
    },
    setProviderReply: (next: () => Response) => {
      reply = next;
    },
    state
  };
};

// Gets a signed quote and sets up a confirmed WISP payment for it that no payment row holds yet.
const prepareNewPaidRun = async (
  backend: ReturnType<typeof installPaidPathBackend>,
  txHash: string
) => {
  const action = 'find_price';
  const prompt = 'I want to buy 1 WISP with COTI.';
  const context = {
    selectedPair: {
      buyToken: { symbol: 'WISP' },
      sellToken: { symbol: 'COTI' },
      mode: 'buy'
    }
  };
  const quote = await invoke({
    kind: 'quote',
    action,
    context,
    payerAddress: payerAccount.address,
    prompt
  });
  assert(quote.status === 200, JSON.stringify(quote.body));
  const payerSignature = await payerAccount.signMessage({
    message: String(quote.body.authorizationMessage)
  });
  backend.state.receipt = {
    blockNumber: '0x10',
    from: payerAccount.address.toLowerCase(),
    logs: [{
      address: String(quote.body.feeTokenAddress).toLowerCase(),
      data: `0x${BigInt(String(quote.body.feeAmountWei)).toString(16)}`,
      topics: [
        TRANSFER_TOPIC,
        topicForAddress(payerAccount.address),
        topicForAddress(String(quote.body.feeRecipient))
      ]
    }],
    status: '0x1'
  };
  backend.state.blockTimestampHex =
    `0x${(Math.floor(Date.parse(String(quote.body.issuedAt)) / 1_000) + 1).toString(16)}`;
  return {
    prompt,
    quote: quote.body,
    runBody: {
      kind: 'run',
      action,
      context,
      payerAddress: payerAccount.address,
      payerSignature,
      paymentTxHash: txHash,
      prompt,
      quoteToken: quote.body.quoteToken,
      requestHash: quote.body.requestHash,
      requestId: quote.body.requestId
    }
  };
};

const providerSuccess = (answer: string) => (): Response =>
  Response.json({
    output_text: JSON.stringify({ answer, warnings: [], actions: [] }),
    usage: { input_tokens: 111, output_tokens: 22, total_tokens: 133 }
  });

Deno.test('a new paid request is verified, stored, sent to the provider once, and its response is stored', async () => {
  resetTradeAgentRuntimeStateForTests();
  const answer = 'WISP and COTI price references are listed separately.';
  const backend = installPaidPathBackend(providerSuccess(answer));
  const txHash = `0x${'44'.repeat(32)}`;
  try {
    const { prompt, quote, runBody } = await prepareNewPaidRun(backend, txHash);
    assert(backend.state.row === null, 'the payment must be new');

    const run = await invoke(runBody);
    assert(run.status === 200, JSON.stringify(run.body));
    assert(run.body.status === 'completed');
    assert(run.body.requestId === quote.requestId);
    assert((run.body.response as { answer?: unknown }).answer === answer);

    assert(backend.state.insertCalls === 1, `expected one insert, received ${backend.state.insertCalls}`);
    assert(backend.state.claimCalls === 0, 'a new payment needs no retry claim');
    assert(backend.state.providerRequests.length === 1, 'expected one provider request');
    const providerRequest = backend.state.providerRequests[0];
    assert(providerRequest.authorization === `Bearer ${providerTestKey}`);
    const providerBody = JSON.parse(providerRequest.body) as {
      input?: Array<{ content?: string; role?: string }>;
      store?: boolean;
    };
    assert(providerBody.store === false);
    const userContent = JSON.parse(String(providerBody.input?.[1]?.content)) as { prompt?: string };
    assert(userContent.prompt === prompt);
    assert(!providerRequest.body.toLowerCase().includes(payerAccount.address.toLowerCase()));
    assert(!providerRequest.body.includes(txHash));

    const stored = backend.state.row as Record<string, unknown> | null;
    assert(stored !== null);
    assert(stored.status === 'completed', JSON.stringify(stored));
    assert(stored.request_id === quote.requestId);
    assert(stored.request_hash === quote.requestHash);
    assert(stored.payment_tx_hash === txHash);
    assert(stored.payer_address === payerAccount.address.toLowerCase());
    assert(stored.fee_amount_wei === quote.feeAmountWei);
    assert(stored.action_type === 'find_price');
    assert(stored.attempt_count === 1);
    assert(stored.claim_token === null && stored.lease_expires_at === null);
    assert(stored.error_message === null && stored.next_attempt_at === null);
    assert((stored.response_json as { answer?: unknown }).answer === answer);
    assert(stored.input_tokens === 111 && stored.output_tokens === 22 && stored.total_tokens === 133);
    assert(typeof stored.completed_at === 'string');
    assert(Date.parse(String(stored.response_expires_at)) > Date.now());

    // The same run again reads the stored response. It makes no second insert or provider call.
    const repeated = await invoke(runBody);
    assert(repeated.status === 200, JSON.stringify(repeated.body));
    assert(repeated.body.status === 'completed');
    assert((repeated.body.response as { answer?: unknown }).answer === answer);
    assert(backend.state.insertCalls === 1);
    assert(backend.state.providerRequests.length === 1);
  } finally {
    backend.restore();
  }
});

Deno.test('a provider failure on a new paid request is stored as failed and is not sent again for the same claim', async () => {
  resetTradeAgentRuntimeStateForTests();
  const backend = installPaidPathBackend(() =>
    Response.json({ error: { message: 'Upstream provider detail that must not be stored.' } }, { status: 500 })
  );
  const txHash = `0x${'55'.repeat(32)}`;
  try {
    const { quote, runBody } = await prepareNewPaidRun(backend, txHash);

    const failedRun = await invoke(runBody);
    assert(failedRun.status === 200, JSON.stringify(failedRun.body));
    assert(failedRun.body.status === 'retryable', JSON.stringify(failedRun.body));
    assert(failedRun.body.requestId === quote.requestId);
    assert(!('response' in failedRun.body));
    assert(backend.state.insertCalls === 1);
    assert(backend.state.providerRequests.length === 1);

    const failed = backend.state.row as Record<string, unknown> | null;
    assert(failed !== null);
    assert(failed.status === 'failed', JSON.stringify(failed));
    assert(failed.attempt_count === 1);
    assert(failed.error_message === 'provider_error', 'only the failure class is stored');
    assert(failed.response_json === null && failed.response_expires_at === null);
    assert(failed.completed_at === null);
    assert(failed.claim_token === null && failed.lease_expires_at === null);
    assert(failed.payment_tx_hash === txHash && failed.request_id === quote.requestId);
    const nextAttemptAt = Date.parse(String(failed.next_attempt_at));
    assert(nextAttemptAt > Date.now() && nextAttemptAt <= Date.now() + 5_000);

    // During the backoff the same run gets no new claim and makes no provider call.
    const backingOff = await invoke(runBody);
    assert(backingOff.status === 202, JSON.stringify(backingOff.body));
    assert(backingOff.body.status === 'processing');
    assert(Number(backingOff.body.retryAfterMs) >= 1_000 && Number(backingOff.body.retryAfterMs) <= 5_000);
    assert(backend.state.claimCalls === 0);
    assert(backend.state.providerRequests.length === 1);
    assert(backend.state.insertCalls === 1);
    assert((backend.state.row as Record<string, unknown>).status === 'failed');

    // After the backoff one new claim (attempt 2) makes one new provider call, and the paid
    // request completes on the same payment row.
    backend.state.row = { ...failed, next_attempt_at: new Date(Date.now() - 1_000).toISOString() };
    const answer = 'WISP and COTI price references are listed separately.';
    backend.setProviderReply(providerSuccess(answer));
    const retried = await invoke(runBody);
    assert(retried.status === 200, JSON.stringify(retried.body));
    assert(retried.body.status === 'completed');
    assert((retried.body.response as { answer?: unknown }).answer === answer);
    const afterRetry = backend.counts();
    assert(afterRetry.claimCalls === 1, `expected one retry claim, received ${afterRetry.claimCalls}`);
    assert(afterRetry.providerRequests === 2, `expected two provider requests, received ${afterRetry.providerRequests}`);
    assert(afterRetry.insertCalls === 1);
    const completed = backend.state.row as Record<string, unknown>;
    assert(completed.status === 'completed' && completed.attempt_count === 2, JSON.stringify(completed));
    assert(completed.claim_token === null && completed.error_message === null);
  } finally {
    backend.restore();
  }
});
