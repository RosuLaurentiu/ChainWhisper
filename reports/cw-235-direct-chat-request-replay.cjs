'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Module } = require('node:module');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { BrowserProvider, Interface, toQuantity } = require('@coti-io/coti-ethers');

const app = path.resolve(__dirname, '..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const markerSha256 = '26e3b7418ff3b308206ead47042909ada3d21aa13bdd2735348e76ae92d87281';
const nativeSha256 = '7e11d5d89d65238fff25e799ad93173189e3a5c2f78855b2d27619c2dea654fd';

async function main(markerPath, nativePath) {
  assert(markerPath && nativePath, 'Pass the compiled CW-235 marker and the archived Direct Chat native result.');
  const marker = readFileSync(markerPath), nativeBytes = readFileSync(nativePath);
  assert.equal(sha(marker), markerSha256);
  assert.equal(sha(nativeBytes), nativeSha256);
  const { releaseSha256, ...release } = JSON.parse(marker);
  assert.equal(sha(JSON.stringify(release)), releaseSha256);
  const native = JSON.parse(nativeBytes);
  const component = release.chat.directChatV2;
  const chainId = BigInt(release.p2p.chainId);
  assert.deepEqual([native.chainId, native.genesisHash, native.contract.toLowerCase(), native.runtimeHash],
    [String(chainId), release.p2p.genesisHash, component.address, component.runtimeBytecodeHash]);
  assert(native.pendingRequestVerified && native.promotedAfterAccept);
  const [sender, recipient] = native.actors.map(({ actor }) => actor.toLowerCase());
  const [requested, message, accepted] = native.receipts;
  assert.deepEqual(native.receipts.map(row => row.name), ['request', 'message', 'accept']);

  const name = path.join(app, 'cw235-direct-chat-request-replay.cjs');
  const { outputFiles } = require('esbuild').buildSync({
    absWorkingDir: app, stdin: { contents: [
      "export { CW235_DESKTOP_RELEASE } from './src/lib/cw235DesktopRelease';",
      "export { DIRECT_CHAT_V2_ABI, bindDirectChatV2MetaMaskCapability, releaseDirectChatV2MetaMaskCapability } from './src/lib/directChatV2Chain';",
      "export { createDirectChatV2Session } from './src/lib/directChatV2Session';"
    ].join('\n'), resolveDir: app, sourcefile: path.basename(name) },
    bundle: true, format: 'cjs', platform: 'node', packages: 'external', write: false,
    define: { 'import.meta.env': JSON.stringify({ VITE_CW235_DESKTOP: 'cw-235', VITE_LOW_RPC_TRIAL: release.dex.graph }) }
  });
  const result = new Module(name, module);
  result.filename = name;
  result.paths = Module._nodeModulePaths(app);
  result._compile(outputFiles[0].text, name);
  const api = result.exports;
  assert.deepEqual(api.CW235_DESKTOP_RELEASE, release);

  const allowed = new Set(['eth_chainId', 'eth_blockNumber', 'eth_getBlockByNumber', 'eth_getCode', 'eth_call',
    'eth_getLogs', 'eth_getTransactionReceipt']);
  let requests = 0, last = 0;
  let queue = Promise.resolve();
  function rpc(method, params = []) {
    const read = queue.then(async () => {
      const id = ++requests;
      assert(allowed.has(method) && id <= 100, 'Read-only request scope');
      await delay(Math.max(0, 170 - (Date.now() - last)));
      last = Date.now();
      const response = await fetch('https://testnet.coti.io/rpc', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(9000),
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params })
      });
      const body = await response.json();
      assert(response.ok && body.id === id && !body.error && body.result != null,
        method + ' HTTP ' + response.status + ' RPC ' + (body.error?.code ?? ''));
      return body.result;
    });
    queue = read.catch(() => {});
    return read;
  }
  const block = async number => {
    const found = await rpc('eth_getBlockByNumber', [number === 'latest' ? number : toQuantity(number), false]);
    return { ...found, number: Number(found.number), timestamp: Number(found.timestamp) };
  };
  assert.equal(BigInt(await rpc('eth_chainId')), chainId);
  assert.equal((await block(0)).hash, native.genesisHash);
  assert.equal((await block(BigInt(component.deploymentBlock))).hash, component.deploymentBlockHash);
  const abi = new Interface([...api.DIRECT_CHAT_V2_ABI, 'event ConversationAccepted(bytes32 indexed conversationId,address indexed account)']);
  const names = ['ConversationCreated', 'MessagePosted', 'ConversationAccepted'];
  for (const [index, row] of native.receipts.entries()) {
    const canonical = await block(BigInt(row.blockNumber));
    const receipt = await rpc('eth_getTransactionReceipt', [row.hash]);
    assert.deepEqual([receipt.transactionHash, receipt.blockHash, canonical.hash, receipt.status, receipt.to],
      [row.hash, row.blockHash, row.blockHash, '0x1', component.address]);
    assert(canonical.transactions.includes(row.hash));
    const event = abi.getEvent(names[index]);
    const matching = receipt.logs.filter(log => log.address === component.address &&
      log.topics[0] === event.topicHash && log.topics[1] === native.conversationId);
    assert.equal(matching.length, 1);
    const decoded = abi.decodeEventLog(event, matching[0].data, matching[0].topics);
    const actor = [decoded.createdBy, decoded.sender, decoded.account][index];
    assert.equal(actor.toLowerCase(), index === 2 ? recipient : sender);
  }

  const latest = await block('latest');
  const head = await block(latest.number - 5);
  const tag = { blockHash: head.hash, requireCanonical: true };
  const manifest = { chainId, contractAddress: component.address, deploymentBlock: BigInt(component.deploymentBlock),
    runtimeBytecodeHash: component.runtimeBytecodeHash };
  const readProvider = {
    getCode: address => rpc('eth_getCode', [address.toLowerCase(), tag]),
    call: ({ to, from, data }) => rpc('eth_call', [{ to: to.toLowerCase(), ...(from ? { from: from.toLowerCase() } : {}), data }, tag]),
    getBlock: block,
    getLogs: async ({ address, fromBlock, toBlock, topics }) => {
      const logs = await rpc('eth_getLogs', [{ address, fromBlock: toQuantity(fromBlock), toBlock: toQuantity(toBlock), topics }]);
      return logs.map(log => ({ ...log, blockNumber: Number(log.blockNumber), index: Number(log.logIndex) }));
    }
  };
  const deny = () => { throw new Error('Public metadata replay cannot unlock, sign or send'); };
  async function open() {
    const browserProvider = new BrowserProvider({ request: async ({ method }) => {
      if (method === 'eth_accounts') return [recipient];
      if (method === 'eth_chainId') return toQuantity(chainId);
      return deny();
    } });
    try {
      const capability = await api.bindDirectChatV2MetaMaskCapability({
        browserProvider, signer: await browserProvider.getSigner(recipient), readProvider, ownerAddress: recipient,
        chainId, assertCurrent: async () => {}
      });
      try {
        const session = api.createDirectChatV2Session({
          ownerAddress: recipient, manifest, retireNonceAttempt: deny, runOwnerTransactionFlow: deny,
          getOwnerCapability: async needsPrivacy => needsPrivacy ? deny() : capability
        });
        const pending = await session.listRequests(undefined, 32n);
        assert(pending && !pending.requests.some(row => row.conversationId === native.conversationId));
        const first = await session.listConversations(undefined, 32n);
        const preview = first.previews.find(row => row.conversationId === native.conversationId);
        assert(preview && preview.peer.toLowerCase() === sender && preview.messageCount > 0n);
        assert.equal(String(preview.createdBlock), requested.blockNumber);
        const { dependencies } = await session.incomingHistory();
        const height = BigInt(message.blockNumber);
        assert.equal((await dependencies.readCanonicalBlock(height)).hash, message.blockHash);
        const incoming = await dependencies.readIncomingPage({ fromBlock: height, toBlock: height });
        const event = incoming.find(row => row.transactionHash === message.hash);
        assert(event);
        assert.deepEqual([event.conversationId, event.sender.toLowerCase(), event.recipient.toLowerCase(), event.blockHash],
          [native.conversationId, sender, recipient, message.blockHash]);
        return { conversationId: preview.conversationId, peer: preview.peer.toLowerCase(),
          messageCount: String(preview.messageCount), messageId: String(event.messageId), messageBlock: String(event.blockNumber) };
      } finally {
        api.releaseDirectChatV2MetaMaskCapability(capability);
      }
    } finally {
      browserProvider.destroy();
    }
  }

  const first = await open(), reopened = await open();
  assert.deepEqual(first, reopened);
  assert.equal((await block(head.number)).hash, head.hash);
  process.stdout.write(JSON.stringify({
    schema: 'CW235_APP_DIRECT_CHAT_REQUEST_READBACK_V1', releaseSha256, markerSha256, nativeSha256,
    appBundleSha256: sha(outputFiles[0].text), chainId: String(chainId), contract: component.address,
    runtimeBytecodeHash: component.runtimeBytecodeHash, canonicalReadback: { number: String(head.number), hash: head.hash },
    requestReceipt: requested.hash, messageReceipt: message.hash, acceptanceReceipt: accepted.hash,
    originallyPendingFromArchivedNativeRead: true, acceptedRequestExcluded: true, conversationAfterReopen: reopened,
    canonicalMessageMetadataRecovered: true, publicReads: requests, connectedWallet: false,
    messageDecryption: false, transactionsSent: 0
  }, null, 2) + '\n');
}

main(process.argv[2], process.argv[3]).catch(error => { console.error(error.message); process.exitCode = 1; });
