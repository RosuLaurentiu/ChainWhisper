import { privateKeyToAccount } from 'viem/accounts';
import {
  buildChatImageSessionAuthorizationMessage,
  verifyChatImageSessionToken
} from '../_shared/chat-image-session.ts';
import {
  ChatImageRequestError,
  getChatImageClientHash,
  getChatImageClientRateKey
} from '../_shared/chat-image-request-security.ts';

const SUPABASE_URL = 'https://chat-image-session-test.supabase.co';
const SESSION_SECRET = 'a'.repeat(64);
const CHAT_IMAGE_CHAIN_ID_HEX = '0x6c11a0';

Deno.env.set('SUPABASE_URL', SUPABASE_URL);
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service-role-test-key');
Deno.env.set('CHAT_IMAGE_RATE_LIMIT_SECRET', 'chat-image-rate-limit-test-secret-0123456789abcdef');
Deno.env.set('CHAT_IMAGE_SESSION_SECRET', SESSION_SECRET);
Deno.env.set('CHAT_IMAGE_CHAIN_ID_HEX', CHAT_IMAGE_CHAIN_ID_HEX);

const { handleChatImageSessionHttpRequest } = await import('./index.ts');

function assert(condition: unknown, message = 'Assertion failed'): asserts condition {
  if (!condition) throw new Error(message);
}

const authorizationFor = (ownerAddress: string) => {
  const issuedAt = Math.floor(Date.now() / 1000);
  return {
    audience: SUPABASE_URL,
    chainId: CHAT_IMAGE_CHAIN_ID_HEX,
    expiresAt: issuedAt + 900,
    issuedAt,
    nonce: 'b'.repeat(64),
    ownerAddress
  };
};

const SESSION_CLAIM_RPC = '/rest/v1/rpc/claim_chat_image_session_work';

type SessionClaimArgs = { p_client_hash?: string; p_expires_at?: string; p_request_hash?: string };

const withAdmission = async (
  operation: () => Promise<void>,
  claims: SessionClaimArgs[] = []
) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith(SESSION_CLAIM_RPC)) {
      claims.push(JSON.parse(String(init?.body ?? '{}')) as SessionClaimArgs);
      return new Response(JSON.stringify([{ allowed: true, retry_after_seconds: 0 }]), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    throw new Error(`Unexpected privileged request: ${url}`);
  }) as typeof fetch;
  try {
    await operation();
  } finally {
    globalThis.fetch = originalFetch;
  }
};

Deno.test('valid wallet authorization issues an exact owner-scoped upload token', async () => {
  await withAdmission(async () => {
    const owner = privateKeyToAccount(`0x${'11'.repeat(32)}`);
    const authorization = authorizationFor(owner.address);
    const signature = await owner.signMessage({
      message: buildChatImageSessionAuthorizationMessage(authorization)
    });
    const response = await handleChatImageSessionHttpRequest(new Request(
      `${SUPABASE_URL}/functions/v1/chat-image-session`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
        body: JSON.stringify({ ...authorization, signature })
      }
    ));
    const responseBody = await response.text();
    assert(response.status === 200, responseBody);
    const body = JSON.parse(responseBody) as { token?: string; expiresAt?: number };
    assert(typeof body.token === 'string');
    assert(body.expiresAt === authorization.expiresAt);
    const verified = await verifyChatImageSessionToken({
      expectedChainId: authorization.chainId,
      expectedOwnerAddress: owner.address,
      secretHex: SESSION_SECRET,
      supabaseUrl: SUPABASE_URL,
      token: body.token
    });
    assert(verified.ownerAddress === owner.address.toLowerCase());
  });
});

Deno.test('invalid or wrongly signed requests do not take the shared work budget (CW-154)', async () => {
  const originalFetch = globalThis.fetch;
  let claims = 0;
  globalThis.fetch = (async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/rest/v1/rpc/')) claims += 1;
    throw new Error(`Unexpected privileged request: ${url}`);
  }) as typeof fetch;
  try {
    const owner = privateKeyToAccount(`0x${'44'.repeat(32)}`);
    const attacker = privateKeyToAccount(`0x${'55'.repeat(32)}`);
    const authorization = authorizationFor(owner.address);
    const wrongSignature = await attacker.signMessage({ message: buildChatImageSessionAuthorizationMessage(authorization) });
    for (const body of ['', '{}', JSON.stringify({ ...authorization, signature: wrongSignature })]) {
      const response = await handleChatImageSessionHttpRequest(new Request(
        `${SUPABASE_URL}/functions/v1/chat-image-session`,
        { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.12' }, body }
      ));
      assert(response.status === 400 || response.status === 403, `${response.status} ${await response.text()}`);
    }
    assert(claims === 0, `junk requests took ${claims} work claims`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test('a signature from another wallet cannot mint a claimed-owner session', async () => {
  await withAdmission(async () => {
    const owner = privateKeyToAccount(`0x${'22'.repeat(32)}`);
    const attacker = privateKeyToAccount(`0x${'33'.repeat(32)}`);
    const authorization = authorizationFor(owner.address);
    const signature = await attacker.signMessage({
      message: buildChatImageSessionAuthorizationMessage(authorization)
    });
    const response = await handleChatImageSessionHttpRequest(new Request(
      `${SUPABASE_URL}/functions/v1/chat-image-session`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.11' },
        body: JSON.stringify({ ...authorization, signature })
      }
    ));
    assert(response.status === 403, await response.text());
  });
});

const sha256Hex = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

const postSession = (body: Record<string, unknown>, clientAddress: string): Promise<Response> =>
  handleChatImageSessionHttpRequest(new Request(
    `${SUPABASE_URL}/functions/v1/chat-image-session`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': clientAddress },
      body: JSON.stringify(body)
    }
  ));

Deno.test('session issue claims its own work kind and names the signed request', async () => {
  const claims: SessionClaimArgs[] = [];
  // withAdmission rejects every other privileged request, so a claim on the shared
  // confirmation kind (claim_chat_image_work) fails this test.
  await withAdmission(async () => {
    const owner = privateKeyToAccount(`0x${'66'.repeat(32)}`);
    const authorization = authorizationFor(owner.address);
    const message = buildChatImageSessionAuthorizationMessage(authorization);
    const signature = await owner.signMessage({ message });
    const response = await postSession({ ...authorization, signature }, '203.0.113.20');
    assert(response.status === 200, await response.text());
    assert(claims.length === 1, `expected one claim, received ${claims.length}`);
    assert(/^[0-9a-f]{64}$/u.test(claims[0].p_client_hash ?? ''));
    assert(claims[0].p_request_hash === await sha256Hex(message));
    assert(claims[0].p_expires_at === new Date(authorization.expiresAt * 1000).toISOString());
    assert(!('p_kind' in claims[0]), 'session issue must not name the confirmation work kind');
  }, claims);
});

Deno.test('a repeated identical signed request gets the same answer and the same request hash', async () => {
  const claims: SessionClaimArgs[] = [];
  await withAdmission(async () => {
    const owner = privateKeyToAccount(`0x${'77'.repeat(32)}`);
    const authorization = authorizationFor(owner.address);
    const signature = await owner.signMessage({
      message: buildChatImageSessionAuthorizationMessage(authorization)
    });
    const body = { ...authorization, signature };
    const first = await postSession(body, '203.0.113.21');
    const second = await postSession(body, '203.0.113.21');
    const replayFromOtherAddress = await postSession(body, '198.51.100.7');
    const firstBody = await first.text();
    assert(first.status === 200, firstBody);
    assert(await second.text() === firstBody, 'a repeat must return the same token and expiry');
    assert(await replayFromOtherAddress.text() === firstBody);
    // The database dedupes on p_request_hash: the same value means no new project budget.
    assert(claims.length === 3);
    assert(claims[1].p_request_hash === claims[0].p_request_hash);
    assert(claims[2].p_request_hash === claims[0].p_request_hash);
    assert(claims[2].p_client_hash !== claims[0].p_client_hash);

    const other = { ...authorization, nonce: 'c'.repeat(64) };
    const otherSignature = await owner.signMessage({
      message: buildChatImageSessionAuthorizationMessage(other)
    });
    const third = await postSession({ ...other, signature: otherSignature }, '203.0.113.21');
    assert(third.status === 200, await third.text());
    assert(claims[3].p_request_hash !== claims[0].p_request_hash, 'a new nonce is new work');
  }, claims);
});

Deno.test('a rejected session claim returns 429 with retry-after and no token', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith(SESSION_CLAIM_RPC)) {
      return new Response(
        JSON.stringify([{ allowed: false, reason: 'client_limit', retry_after_seconds: 120 }]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected privileged request: ${url}`);
  }) as typeof fetch;
  try {
    const owner = privateKeyToAccount(`0x${'88'.repeat(32)}`);
    const authorization = authorizationFor(owner.address);
    const signature = await owner.signMessage({
      message: buildChatImageSessionAuthorizationMessage(authorization)
    });
    const response = await postSession({ ...authorization, signature }, '203.0.113.22');
    const body = JSON.parse(await response.text()) as { error?: string; token?: string };
    assert(response.status === 429, JSON.stringify(body));
    assert(response.headers.get('retry-after') === '120');
    assert(body.error === 'client_limit' && !('token' in body));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

const RATE_LIMIT_SECRET = 'chat-image-rate-limit-test-secret-0123456789abcdef';

const requestFrom = (headers: Record<string, string>): Request =>
  new Request(`${SUPABASE_URL}/functions/v1/chat-image-session`, { method: 'POST', headers });

Deno.test('chat image client rate key keeps IPv4 and uses the /64 prefix for IPv6', async () => {
  assert(getChatImageClientRateKey(requestFrom({ 'x-forwarded-for': '203.0.113.10' })) === '203.0.113.10');
  assert(
    getChatImageClientRateKey(requestFrom({ 'x-forwarded-for': '198.51.100.44, 203.0.113.10' })) ===
      '203.0.113.10'
  );
  assert(
    getChatImageClientRateKey(requestFrom({ 'x-forwarded-for': '::ffff:203.0.113.10' })) === '203.0.113.10'
  );
  assert(
    getChatImageClientRateKey(requestFrom({ 'cf-connecting-ip': '2001:DB8:85A3:1::8A2E:370:7334' })) ===
      '2001:db8:85a3:1::/64'
  );

  const hashFor = (address: string) =>
    getChatImageClientHash(requestFrom({ 'x-forwarded-for': address }), RATE_LIMIT_SECRET);
  const first = await hashFor('2001:db8:85a3:1::1');
  assert(first === await hashFor('2001:db8:85a3:1:ffff:ffff:ffff:ffff'), 'one /64 is one client');
  assert(first === await hashFor('2001:0db8:85a3:0001:0000:0000:0000:0002'));
  assert(first !== await hashFor('2001:db8:85a3:2::1'), 'another /64 is another client');
  assert(await hashFor('203.0.113.10') === await hashFor('::ffff:203.0.113.10'));
  assert(await hashFor('203.0.113.10') !== await hashFor('203.0.113.11'), 'IPv4 keeps the full address');
});

Deno.test('chat image client identity fails closed on a value that is not an IP address', () => {
  for (const headers of [
    {},
    { 'x-forwarded-for': 'unknown' },
    { 'x-forwarded-for': '203.0.113' },
    { 'x-forwarded-for': '203.0.113.256' },
    { 'x-forwarded-for': '2001:db8:::1' },
    { 'x-forwarded-for': '1:2:3:4:5:6:7:8:9' },
    { 'x-forwarded-for': 'fe80::1%eth0' },
    { 'x-forwarded-for': '...' }
  ] as Record<string, string>[]) {
    let status = 0;
    try {
      getChatImageClientRateKey(requestFrom(headers));
    } catch (error) {
      status = error instanceof ChatImageRequestError ? error.status : -1;
    }
    assert(status === 503, `expected 503 for ${JSON.stringify(headers)}, received ${status}`);
  }
});
