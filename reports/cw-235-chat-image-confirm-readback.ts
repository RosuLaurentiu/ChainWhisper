import { sha256Hex } from '../supabase/functions/_shared/chat-image-authorization.ts';

const validation = Deno.args[0];
if (!validation || Deno.args.length !== 1) throw new Error('Pass the contract validation directory.');
const backend = 'https://cw235-confirm-fixture.invalid';
const rpcEndpoint = 'https://testnet.coti.io/rpc';
const chain = '0x6c11a0';
const hash = (value: string) => sha256Hex(new TextEncoder().encode(value));
function check(test: unknown, label: string): asserts test {
  if (!test) throw new Error(label);
}
async function pinned(file: string, digest: string) {
  const raw = await Deno.readTextFile(file);
  check(await hash(raw) === digest, 'Pinned input changed');
  return JSON.parse(raw);
}
const build = await pinned('.tmp/cw235-desktop/CW235_BUILD_IDENTITY.json',
  '017c1b224e913ad9ba192e92b487b8e4ddc3f720d8c8dc883f802e255e5a333e');
const direct = await pinned(validation + '/reports/cw-235-direct-chat-request-result.json',
  '7e11d5d89d65238fff25e799ad93173189e3a5c2f78855b2d27619c2dea654fd');
const group = await pinned(validation + '/reports/cw-235-group-chat-result.json',
  '490779df2ba326c5fa79ec4a1201293b02edcc412dbb75cc146eccedd7acbedd');
for (const [config, result] of [[build.chat.directChatV2, direct], [build.chat.groupChatV2, group]]) {
  check(config.address === result.contract.toLowerCase() && config.runtimeBytecodeHash === result.runtimeHash, 'Chat deployment differs');
}
for (const [name, value] of Object.entries({
  SUPABASE_URL: backend,
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-role',
  CHAT_IMAGE_RATE_LIMIT_SECRET: 'synthetic-cw235-only-rate-limit-test-secret',
  CHAT_IMAGE_CHAIN_ID_HEX: chain,
  COTI_RPC_URL: rpcEndpoint,
  DIRECT_CHAT_V2_ADDRESS: build.chat.directChatV2.address,
  GROUP_CHAT_V2_ADDRESS: build.chat.groupChatV2.address
})) Deno.env.set(name, value);

const { handleChatImageConfirmHttpRequest } = await import('../supabase/functions/chat-image-confirm/index.ts');
const nativeFetch = globalThis.fetch;
const realTime = Date.now;
let calls = 0;
const allowed = new Set(['eth_chainId', 'eth_getBlockByNumber', 'eth_getTransactionByHash', 'eth_getTransactionReceipt']);
async function rpc(method: string, params: unknown[] = []) {
  check(allowed.has(method) && ++calls <= 10, 'Public RPC bound');
  const id = calls;
  const response = await nativeFetch(rpcEndpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params })
  });
  check(response.ok, 'Public RPC HTTP status');
  const body = await response.json();
  check(body.id === id && !body.error && body.result, 'Public RPC response');
  return body.result;
}
check(await rpc('eth_chainId') === chain, 'COTI chain changed');
const genesis = await rpc('eth_getBlockByNumber', ['0x0', false]);
check(genesis.hash === direct.genesisHash && genesis.hash === group.genesisHash, 'COTI genesis changed');
const token = 'ab'.repeat(32);
const tokenHash = await sha256Hex(new Uint8Array(32).fill(0xab));
const results = [];
for (const row of [
  { kind: 'direct', proof: direct, name: 'message', owner: direct.actors[0].actor, target: direct.actors[1].actor.toLowerCase() },
  { kind: 'group', proof: group, name: 'after-join', owner: group.accounts[0].actor, target: group.groupId }
]) {
  const known = row.proof.receipts.find((item: { name: string }) => item.name === row.name);
  check(known, 'Recorded message receipt unavailable');
  const blockNumber = '0x' + BigInt(known.blockNumber).toString(16);
  const [receipt, tx, block] = await Promise.all([
    rpc('eth_getTransactionReceipt', [known.hash]),
    rpc('eth_getTransactionByHash', [known.hash]),
    rpc('eth_getBlockByNumber', [blockNumber, false])
  ]);
  check(receipt.status === '0x1' && receipt.blockHash === known.blockHash && tx.blockHash === known.blockHash &&
    block.hash === known.blockHash && receipt.transactionHash === known.hash && tx.hash === known.hash &&
    tx.from.toLowerCase() === row.owner.toLowerCase() && tx.to.toLowerCase() === row.proof.contract.toLowerCase(),
    'Canonical message differs from the selected fixture');
  const sentAt = Number(BigInt(block.timestamp) * 1000n);
  const blobId = '12345678-abcd-40ef-9234-567890abcdef';
  let patched = false;
  const reply = (value: unknown) => Promise.resolve(new Response(JSON.stringify(value), {
    headers: { 'content-type': 'application/json' }
  }));
  Deno.env.set('CHAT_IMAGE_DEPLOYMENT', JSON.stringify({
    direct: build.chat.directChatV2.address,
    group: build.chat.groupChatV2.address,
    predecessor: {
      cutoverAt: new Date(sentAt - 60_000).toISOString(),
      direct: '0x5555555555555555555555555555555555555555',
      group: '0x6666666666666666666666666666666666666666'
    }
  }));
  Date.now = () => sentAt + 5_000;
  globalThis.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === rpcEndpoint) {
      const { method, params } = JSON.parse(String(init?.body));
      if (method === 'eth_chainId') return reply({ result: chain });
      if (method === 'eth_getBlockByNumber' && params[0] === blockNumber) return reply({ result: block });
      if (params[0] === known.hash && method === 'eth_getTransactionByHash') return reply({ result: tx });
      if (params[0] === known.hash && method === 'eth_getTransactionReceipt') return reply({ result: receipt });
    }
    if (url.startsWith(backend + '/rest/v1/rpc/claim_chat_image_work')) return reply([{ allowed: true }]);
    if (url.startsWith(backend + '/rest/v1/chat_image_uploads')) {
      if (init?.method === 'PATCH') {
        check(!patched, 'Unexpected second confirmation');
        patched = true;
        return reply([{ blob_id: blobId, confirmed_tx_hash: known.hash }]);
      }
      return reply({ authorization_version: 2, protocol_version: 2, confirmation_token_hash: tokenHash,
        confirmed_at: null, confirmed_tx_hash: null, owner_address: row.owner, conversation_kind: row.kind,
        conversation_target: row.target, created_at: new Date(sentAt - 1_000).toISOString() });
    }
    return Promise.reject(new Error('Unexpected request'));
  };
  try {
    const response = await handleChatImageConfirmHttpRequest(new Request(backend + '/functions/v1/chat-image-confirm', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.91' },
      body: JSON.stringify({ blobId, txHash: known.hash, confirmationToken: token })
    }));
    check(response.status === 200 && patched, 'Candidate confirmation rejected the canonical receipt');
    results.push({ kind: row.kind, contract: row.proof.contract, transaction: known.hash, block: known.blockNumber,
      blockHash: known.blockHash, handlerStatus: 200, syntheticRowUpdated: true });
  } finally {
    globalThis.fetch = nativeFetch;
    Date.now = realTime;
  }
}
console.log(JSON.stringify({ kind: 'CW235_CHAT_IMAGE_CONFIRM_RECEIPT_READBACK', chain: String(BigInt(chain)),
  genesisHash: genesis.hash, appReleaseSha256: build.releaseSha256, results, publicReads: calls,
  liveSupabaseMutation: false, newTransactionSent: false }, null, 2));
