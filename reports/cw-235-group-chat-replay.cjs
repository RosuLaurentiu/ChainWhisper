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
const nativeSha256 = '490779df2ba326c5fa79ec4a1201293b02edcc412dbb75cc146eccedd7acbedd';

async function main(markerPath, nativePath) {
  assert(markerPath && nativePath, 'Pass the compiled CW-235 marker and the archived Group Chat native result.');
  const marker = readFileSync(markerPath), nativeBytes = readFileSync(nativePath);
  assert.equal(sha(marker), markerSha256);
  assert.equal(sha(nativeBytes), nativeSha256);
  const { releaseSha256, ...release } = JSON.parse(marker);
  assert.equal(sha(JSON.stringify(release)), releaseSha256);
  const native = JSON.parse(nativeBytes);
  const component = release.chat.groupChatV2;
  const chainId = BigInt(release.p2p.chainId), groupId = BigInt(native.groupId);
  assert.deepEqual([native.chainId, native.genesisHash, native.contract.toLowerCase(), native.runtimeHash, native.deploymentSha256],
    [String(chainId), release.p2p.genesisHash, component.address, component.runtimeBytecodeHash, release.componentDeploymentSha256]);
  const [admin, member] = native.accounts.map(({ actor }) => actor.toLowerCase());
  const [invite, beforeJoin, accepted, synced, afterJoin] = native.receipts;
  assert.deepEqual(native.receipts.map(row => row.name), ['invite', 'before-join', 'accept', 'sync', 'after-join']);
  assert(native.inviteVisibleBeforeAcceptance && native.inviteAccepted && native.priorEpochRestricted);

  const name = path.join(app, 'cw235-group-chat-replay.cjs');
  const { outputFiles } = require('esbuild').buildSync({
    absWorkingDir: app, stdin: { contents: [
      "export { CW235_DESKTOP_RELEASE } from './src/lib/cw235DesktopRelease';",
      "export { GROUP_CHAT_V2_ABI, bindGroupChatV2MetaMaskCapability, releaseGroupChatV2MetaMaskCapability } from './src/lib/groupChatV2Chain';",
      "export { createGroupChatV2Session } from './src/lib/groupChatV2Session';",
      "export { normalizeGroupChatV2HistoryEvents } from './src/lib/groupChatV2History';"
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

  const allowed = new Set(['eth_chainId', 'eth_getBlockByNumber', 'eth_getCode', 'eth_call', 'eth_getLogs', 'eth_getTransactionReceipt']);
  let requests = 0, last = 0, queue = Promise.resolve();
  function rpc(method, params = []) {
    const read = queue.then(async () => {
      const id = ++requests;
      assert(allowed.has(method) && id <= 115, 'Read-only request scope');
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
  const abi = new Interface(api.GROUP_CHAT_V2_ABI);
  const names = ['GroupInviteCreated', 'GroupMessagePosted', 'GroupInviteAccepted', 'GroupEpochEnvelopeSynchronized', 'GroupMessagePosted'];
  const eventArgs = [];
  for (const [index, row] of native.receipts.entries()) {
    const canonical = await block(BigInt(row.blockNumber));
    const receipt = await rpc('eth_getTransactionReceipt', [row.hash]);
    assert.deepEqual([receipt.transactionHash, receipt.blockHash, canonical.hash, receipt.status, receipt.to],
      [row.hash, row.blockHash, row.blockHash, '0x1', component.address]);
    assert(canonical.transactions.includes(row.hash));
    const event = abi.getEvent(names[index]);
    const matching = receipt.logs.filter(log => log.address === component.address &&
      log.topics[0] === event.topicHash && BigInt(log.topics[1]) === groupId);
    assert.equal(matching.length, 1);
    eventArgs.push(abi.decodeEventLog(event, matching[0].data, matching[0].topics));
  }
  const [invitation, initialMessage, acceptance, synchronization, joinedMessage] = eventArgs;
  assert.deepEqual([invitation.member.toLowerCase(), acceptance.member.toLowerCase(), synchronization.member.toLowerCase()],
    [member, member, admin]);
  assert(initialMessage.epoch < joinedMessage.epoch && synchronization.epoch === joinedMessage.epoch);
  assert(initialMessage.membershipRevision < acceptance.membershipRevision &&
    joinedMessage.membershipRevision === acceptance.membershipRevision);

  const latest = await block('latest');
  const head = await block(latest.number - 5);
  const tag = { blockHash: head.hash, requireCanonical: true };
  const manifest = { chainId, contractAddress: component.address, deploymentBlock: BigInt(component.deploymentBlock),
    runtimeBytecodeHash: component.runtimeBytecodeHash };
  const readProvider = {
    getCode: address => rpc('eth_getCode', [address.toLowerCase(), tag]),
    call: ({ to, data }) => rpc('eth_call', [{ to: to.toLowerCase(), data }, tag]),
    getBlock: block,
    getLogs: async ({ address, fromBlock, toBlock, topics }) => {
      const logs = await rpc('eth_getLogs', [{ address, fromBlock: toQuantity(fromBlock), toBlock: toQuantity(toBlock), topics }]);
      return logs.map(log => ({ ...log, blockNumber: Number(log.blockNumber), index: Number(log.logIndex) }));
    }
  };
  const deny = () => { throw new Error('Public metadata replay cannot unlock, sign or send'); };
  async function open() {
    const browserProvider = new BrowserProvider({ request: async ({ method }) => {
      if (method === 'eth_accounts') return [member];
      if (method === 'eth_chainId') return toQuantity(chainId);
      return deny();
    } });
    try {
      const capability = await api.bindGroupChatV2MetaMaskCapability({
        browserProvider, signer: await browserProvider.getSigner(member), readProvider, ownerAddress: member,
        chainId, assertCurrent: async () => {}
      });
      try {
        const session = api.createGroupChatV2Session({
          ownerAddress: member, manifest, retireNonceAttempt: deny, runOwnerTransactionFlow: deny,
          getOwnerCapability: async needsPrivacy => needsPrivacy ? deny() : capability
        });
        const group = await session.inspect(groupId);
        assert(group?.admin.toLowerCase() === admin && group.currentEpoch >= joinedMessage.epoch);
        const account = await session.inspectMember(groupId, member);
        assert(account.active && account.firstReadableMessageId === joinedMessage.messageId);
        const state = await session.inspectInvite(groupId, member);
        assert(!state.pending && !state.effective);
        const ranges = await session.membershipRanges(groupId);
        const readable = ({ membershipRevision }) => ranges.some(range => range.joinedRevision <= membershipRevision &&
          (range.leftRevision === 0n || membershipRevision < range.leftRevision));
        const firstBlock = BigInt(beforeJoin.blockNumber), lastBlock = BigInt(afterJoin.blockNumber);
        const logs = await session.historyPage(groupId, firstBlock, lastBlock);
        const earlier = logs.find(log => log.transactionHash === beforeJoin.hash);
        const later = logs.find(log => log.transactionHash === afterJoin.hash);
        assert(earlier && later && !readable(earlier) && readable(later));
        const normalized = await api.normalizeGroupChatV2HistoryEvents({
          events: [earlier], expectedPreviousMessageId: earlier.messageId - 1n, viewerAddress: member,
          resolveEpochKey: deny, finality: 'finalized', isEventReadable: readable
        });
        assert.equal(normalized.entries.length, 0);
        assert.equal(normalized.lastMessageId, earlier.messageId);
        const anchor = await session.readMessageAnchor(groupId, later.messageId, lastBlock);
        assert(anchor?.blockHash === afterJoin.blockHash);
        return { member, currentEpoch: String(group.currentEpoch), memberCount: String(group.memberCount),
          firstReadableMessageId: String(account.firstReadableMessageId), invitePending: state.pending,
          priorMessageIdExcluded: String(earlier.messageId), priorMessageEpoch: String(earlier.epoch),
          postJoinMessageId: String(anchor.messageId), postJoinMessageEpoch: String(later.epoch),
          postJoinMessageBlock: String(anchor.blockNumber), postJoinMessageBlockHash: anchor.blockHash };
      } finally {
        api.releaseGroupChatV2MetaMaskCapability(capability);
      }
    } finally {
      browserProvider.destroy();
    }
  }

  const first = await open(), reopened = await open();
  assert.deepEqual(first, reopened);
  assert.equal((await block(head.number)).hash, head.hash);
  process.stdout.write(JSON.stringify({
    schema: 'CW235_APP_GROUP_CHAT_READBACK_V1', releaseSha256, markerSha256, nativeSha256,
    appBundleSha256: sha(outputFiles[0].text), chainId: String(chainId), contract: component.address,
    runtimeBytecodeHash: component.runtimeBytecodeHash, groupId: String(groupId), canonicalReadback: { number: String(head.number), hash: head.hash },
    receipts: { invite: invite.hash, beforeJoin: beforeJoin.hash, accepted: accepted.hash, synced: synced.hash, afterJoin: afterJoin.hash },
    membershipAndMessageAnchorAfterReopen: reopened, preJoinMessageCountedWithoutPrivacyKey: true,
    publicReads: requests, connectedWallet: false, messageDecryption: false, transactionsSent: 0
  }, null, 2) + '\n');
}

main(process.argv[2], process.argv[3]).catch(error => { console.error(error.message); process.exitCode = 1; });
