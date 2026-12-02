import { createRequire } from 'node:module';
import { CW235_DESKTOP_RELEASE as release } from '../src/lib/cw235DesktopRelease.ts';
import { sha256Hex } from '../supabase/functions/_shared/chat-image-authorization.ts';

const assert: (condition: unknown, message: string) => asserts condition = (condition, message) => {
  if (!condition) throw new Error(message);
};
const { keccak256 } = createRequire(import.meta.url)('ethers/crypto') as { keccak256: (value: string) => string };
const rpcEndpoint = 'https://testnet.coti.io/rpc';
const database = 'https://cw235-confirm-fixture.invalid';
const chain = '0x6c11a0';
const genesisHash = '0xdb0c31fec249b8bd6ec2d866ec8ec5d17bee2d7ff690bbe8190d813b92b29e8a';
const sourceSha = 'd8a8c3604bafb470ccaab22f448d2c9cd3bef7f72fe11cf3b20e009c44233131';
const resolverSha = '4ff791bbc58d5b827038c68fe8ccba5d34cfbeaa047e9172c81e8188723aadd2';
const appReleaseSha256 = '978da076b7d72c1c1405e36c475046032d525d5748afa175308cb43e48886c2a';
const buildMarkerSha256 = '26e3b7418ff3b308206ead47042909ada3d21aa13bdd2735348e76ae92d87281';
const old = {
  direct: '0xe6b2933ac6407b678769a4db2834e6257a21a02f',
  group: '0xbea25b6066e241fe6ae14fe53367da01cffdf787',
};
const current = { direct: release.chat.directChatV2.address, group: release.chat.groupChatV2.address };
const bob = '0x8b749251cf1f712d4e39fd048c53394af03e10be';
const carol = '0xddbfe89f9decad1b99406be4af8bb613065144be';
const fixtures = [
  // The predecessor receipts are the two CW-039 engineering attachment messages.
  { kind: 'direct', predecessor: true, hash: '0xa7662f92e2b0fd57c64acf5fbaea9770f95b46434540d199683ed12ec6f12fbe',
    runtimeHash: '0x7ba5b1b9cfd675905cd70dc62ad81c841daf6f1ba95dab0738254a36256ca970', target: carol },
  { kind: 'group', predecessor: true, hash: '0x5f05ba11c2cc9c9c28b020f3023b91c90a3189989b685b37ced85c9c5b1bb428',
    runtimeHash: '0x608dedd00c5aeff7ec5f756395cd8269e24be50e9ae3da0f015c030963f88fd9', target: '3' },
  { kind: 'direct', predecessor: false, hash: '0x22d3748c3af00f70f1ec391fbb4b2d77e0de77fa6ca777e472b4141de847c4e0',
    runtimeHash: release.chat.directChatV2.runtimeBytecodeHash, target: carol },
  { kind: 'group', predecessor: false, hash: '0x9bd56d65b880b20502450a4c5206f8263736491a06ac6002ea3000ad70fe8a22',
    runtimeHash: release.chat.groupChatV2.runtimeBytecodeHash, target: '1' },
] as const;
assert(Deno.args.length === 1, 'Expected one compiled App marker path');
const marker = await Deno.readFile(Deno.args[0]);
assert(await sha256Hex(marker) === buildMarkerSha256, 'Compiled App marker changed');
const {releaseSha256, ...compiledRelease} = JSON.parse(new TextDecoder().decode(marker));
assert(releaseSha256 === appReleaseSha256 && JSON.stringify(compiledRelease) === JSON.stringify(release) &&
  await sha256Hex(new TextEncoder().encode(JSON.stringify(release))) === appReleaseSha256, 'App release changed');
assert(await sha256Hex(await Deno.readFile('supabase/functions/chat-image-confirm/index.ts')) === sourceSha, 'Confirmation source changed');
assert(await sha256Hex(await Deno.readFile('supabase/functions/_shared/chat-image-deployment.ts')) === resolverSha, 'Resolver source changed');

const networkFetch = globalThis.fetch;
let publicReads = 0;
async function readRpc<T>(method: string, params: unknown[]): Promise<T> {
  const id = ++publicReads;
  assert(id <= 20 && ['eth_chainId', 'eth_getBlockByNumber', 'eth_getCode', 'eth_getTransactionByHash',
    'eth_getTransactionReceipt'].includes(method), 'Public RPC bound');
  if (id > 1) await new Promise(resolve => setTimeout(resolve, 400));
  const response = await networkFetch(rpcEndpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const result = await response.json();
  assert(response.ok && result.id === id && result.result != null && !result.error, method + ' public read failed (HTTP ' + response.status + ', RPC ' + (result.error?.code ?? 'none') + ')');
  return result.result;
}

assert(await readRpc('eth_chainId', []) === chain, 'Testnet chain ID');
assert((await readRpc<{ hash: string }>('eth_getBlockByNumber', ['0x0', false])).hash === genesisHash, 'Testnet genesis');
for (const [name, value] of Object.entries({
  SUPABASE_URL: database, SUPABASE_SERVICE_ROLE_KEY: 'synthetic-only',
  CHAT_IMAGE_RATE_LIMIT_SECRET: 'synthetic-only-confirmation-rate-limit-secret',
  CHAT_IMAGE_CHAIN_ID_HEX: chain, COTI_RPC_URL: rpcEndpoint,
  DIRECT_CHAT_V2_ADDRESS: old.direct, GROUP_CHAT_V2_ADDRESS: old.group,
})) Deno.env.set(name, value);
const head = await readRpc<{ hash: string; number: string }>('eth_getBlockByNumber', ['latest', false]);
assert(/^0x[0-9a-f]{64}$/.test(head.hash) && /^0x[0-9a-f]+$/.test(head.number), 'Runtime check block');
const { handleChatImageConfirmHttpRequest } = await import('../supabase/functions/chat-image-confirm/index.ts');
const token = 'ab'.repeat(32);
const tokenHash = await sha256Hex(new Uint8Array(32).fill(0xab));
const blobId = '12345678-abcd-40ef-9234-567890abcdef';
const json = (value: unknown) => Promise.resolve(Response.json(value));
const realTime = Date.now;
const results = [];

for (const fixture of fixtures) {
  const contractAddress = (fixture.predecessor ? old : current)[fixture.kind];
  const receipt = await readRpc<{ status: string; blockNumber: string; blockHash: string; transactionHash: string }>(
    'eth_getTransactionReceipt', [fixture.hash]);
  const tx = await readRpc<{ from: string; to: string; hash: string; blockHash: string }>('eth_getTransactionByHash', [fixture.hash]);
  const block = await readRpc<{ timestamp: string; hash: string }>('eth_getBlockByNumber', [receipt.blockNumber, false]);
  const runtime = await readRpc<`0x${string}`>('eth_getCode', [contractAddress, head.number]);
  assert(receipt.status === '0x1' && receipt.transactionHash === fixture.hash && tx.hash === fixture.hash &&
    receipt.blockHash === tx.blockHash && tx.blockHash === block.hash && tx.from.toLowerCase() === bob &&
    tx.to.toLowerCase() === contractAddress && keccak256(runtime) === fixture.runtimeHash, 'Canonical Chat fixture changed');

  const sentAt = Number(BigInt(block.timestamp) * 1000n);
  const scope = fixture.predecessor ? current[fixture.kind] : old[fixture.kind];
  const scenarios = fixture.predecessor ? [
    { name: 'unbound upload before cutoff', contract: null, hasPrevious: true, beforeCutoff: true, status: 200 },
    { name: 'pinned upload after old route removal', contract: contractAddress, hasPrevious: false, beforeCutoff: true, status: 200 },
    { name: 'new upload rejects old receipt', contract: scope, hasPrevious: true, beforeCutoff: false, status: 400 },
  ] : [
    { name: 'current upload at cutoff', contract: contractAddress, hasPrevious: true, beforeCutoff: false, status: 200 },
    { name: 'pinned successor upload after rollback', contract: contractAddress, hasPrevious: false, beforeCutoff: false, status: 200, rollback: true },
    { name: 'old upload rejects new receipt', contract: scope, hasPrevious: true, beforeCutoff: true, status: 400 },
  ];
  for (const scenario of scenarios) {
    const cutoff = sentAt;
    const createdAt = new Date(cutoff - Number(scenario.beforeCutoff)).toISOString();
    if ('rollback' in scenario) Deno.env.delete('CHAT_IMAGE_DEPLOYMENT');
    else Deno.env.set('CHAT_IMAGE_DEPLOYMENT', JSON.stringify({
      ...current,
      ...(scenario.hasPrevious ? { predecessor: { ...old, cutoverAt: new Date(cutoff).toISOString() } } : {}),
    }));
    Date.now = () => cutoff + 5_000;
    let admissions = 0;
    let updates = 0;
    let updateMatchesScope = false;
    globalThis.fetch = (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.href === rpcEndpoint) {
        const { method, params } = JSON.parse(String(init?.body));
        if (method === 'eth_chainId') return json({ result: chain });
        if (method === 'eth_getBlockByNumber' && params[0] === receipt.blockNumber) return json({ result: block });
        if (method === 'eth_getTransactionByHash' && params[0] === fixture.hash) return json({ result: tx });
        if (method === 'eth_getTransactionReceipt' && params[0] === fixture.hash) return json({ result: receipt });
      }
      if (url.origin === database && url.pathname === '/rest/v1/rpc/claim_chat_image_work' && init?.method === 'POST') {
        admissions++;
        return json([{ allowed: true }]);
      }
      if (url.origin === database && url.pathname === '/rest/v1/chat_image_uploads') {
        if (init?.method === 'GET') return json({
          authorization_version: 2, protocol_version: 2, chat_contract_address: scenario.contract,
          confirmation_token_hash: tokenHash, confirmed_at: null, confirmed_tx_hash: null,
          conversation_kind: fixture.kind, conversation_target: fixture.target, owner_address: bob, created_at: createdAt,
        });
        if (init?.method === 'PATCH') {
          const values = JSON.parse(String(init.body));
          updateMatchesScope = url.searchParams.get('blob_id') === 'eq.' + blobId &&
            url.searchParams.get('chat_contract_address') === (scenario.contract ? 'eq.' + scenario.contract : 'is.null') &&
            url.searchParams.get('confirmed_at') === 'is.null' && values.confirmed_tx_hash === fixture.hash &&
            !Object.hasOwn(values, 'chat_contract_address');
          updates++;
          return json({ blob_id: blobId, confirmed_tx_hash: fixture.hash });
        }
      }
      return Promise.reject(new Error('Unexpected request'));
    };
    try {
      const response = await handleChatImageConfirmHttpRequest(new Request(database + '/functions/v1/chat-image-confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.91' },
        body: JSON.stringify({ blobId, txHash: fixture.hash, confirmationToken: token }),
      }));
      const body = await response.json();
      const success = scenario.status === 200;
      const expectedKind = fixture.kind === 'direct' ? 'Direct' : 'Group';
      assert(response.status === scenario.status && admissions === 1 && updates === Number(success) &&
        (success ? updateMatchesScope && body.status === 'confirmed' && body.blobId === blobId
          : body.error === 'Image confirmation transaction is not a ' + expectedKind + ' Chat V2 message.'),
        'Unexpected confirmation result for ' + fixture.kind + ' ' + scenario.name);
      results.push({ kind: fixture.kind, predecessorReceipt: fixture.predecessor, case: scenario.name, contractAddress,
        transactionHash: fixture.hash, blockNumber: String(BigInt(receipt.blockNumber)), blockHash: block.hash,
        status: response.status, syntheticUpdates: updates });
    } finally {
      globalThis.fetch = networkFetch;
      Date.now = realTime;
    }
  }
}

assert((await readRpc<{ hash: string }>('eth_getBlockByNumber', [head.number, false])).hash === head.hash, 'Runtime check block changed');

console.log(JSON.stringify({ kind: 'CW235_CHAT_IMAGE_CUTOVER_REPLAY_V1', chainId: String(BigInt(chain)), genesisHash,
  appReleaseSha256, buildMarkerSha256, confirmationSourceSha256: sourceSha, resolverSourceSha256: resolverSha,
  runtimeBlock: { number: String(BigInt(head.number)), hash: head.hash }, publicReads, results, managedRowChanged: false, transactionSent: false }, null, 2));
