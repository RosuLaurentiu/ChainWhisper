import { POOL_EXIT_PREVIEW_ABI, computePoolExitPreviewContext } from '../../lib/currentDexPoolExitPreview';
import * as poolInputs from '../../lib/currentDexPoolFunding';
import type { PreparedPoolStoredState } from '../../lib/currentDexPreparedPoolSnapshot';
import { AbiCoder, Interface, keccak256, toBeHex } from '@coti-io/coti-ethers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCurrentPoolPositionSubmissionAdapter } from '../../lib/currentDexPoolPositionSubmission';
import { CURRENT_APP_POOL_ENGINEERING_OWNERS } from '../../lib/currentDexC1SwapPolicy';
import { CURRENT_DEX_PENDING_ATTEMPT_KEY, CURRENT_POOL_REFRESH_ATTEMPT_KEY } from '../../lib/currentDexPendingAttempt';
import { issueCurrentDexPoolPositionCapability, assertCurrentPoolPositionPrepared, assertVerifiedCurrentPoolSnapshot, assertVerifiedSupersededPoolSnapshot, resetOwnedPositionBurnHistory } from './currentDexPoolPositionCapability';
import { resolvePreparedDexScope } from '../../lib/currentDexPreparedScope';
import * as preparedScope from '../../lib/currentDexPreparedScope';
import * as deployment from '../../lib/dexV2Deployment';
import { currentPoolPositionAbi as abi, currentPoolNftAbi as nftAbi } from '../../lib/currentDexPoolPosition';
import { usesTransactionScopedPoolSnapshots } from '../../lib/currentDexSnapshotAdmission';
import { resolveCurrentCheapDexCandidate, type CurrentCheapDexCandidateKey } from '../../lib/dexV2Deployment';
const mocks=vi.hoisted(()=>({issue:vi.fn(),graph:vi.fn(),decrypt:vi.fn(),small:vi.fn(),wide:vi.fn(),reader:vi.fn()}));
vi.mock('../../lib/currentDexPreparedPoolSnapshot',async original=>({...await original<typeof import('../../lib/currentDexPreparedPoolSnapshot')>(),createPreparedOwnerPoolSnapshotReader:mocks.reader}));
vi.mock('./ownerCotiMetaMaskCapability',async original=>({...await original<typeof import('./ownerCotiMetaMaskCapability')>(),issueOwnerCotiMetaMaskCapability:mocks.issue}));
vi.mock('../../lib/dexV2Chain',async original=>({...await original<typeof import('../../lib/dexV2Chain')>(),readCurrentSharedPoolDexGraph:mocks.graph}));
vi.mock('../../lib/privateUint256',()=>({decryptPrivateUint256Output:mocks.decrypt,encryptPrivateUint128Input:mocks.small,encryptPrivateUint256Input:mocks.wide}));
const owner=`0x${'22'.repeat(20)}`,recipient=`0x${'33'.repeat(20)}`,hash=toBeHex(30n,32),txHash=toBeHex(40n,32),context=toBeHex(50n,32);
const transfer=new Interface(['event Transfer(address indexed from,address indexed to,(uint256 ciphertextHigh,uint256 ciphertextLow) senderValue,(uint256 ciphertextHigh,uint256 ciphertextLow) receiverValue)']);
const previewAbi = new Interface(POOL_EXIT_PREVIEW_ABI);
const word = (n: bigint | number) => toBeHex(n, 32), empty = (n: number) => Array.from({ length: n }, () => word(0));
const transactionScopedSnapshots = usesTransactionScopedPoolSnapshots(resolveCurrentCheapDexCandidate('cheap-history'));
type Mutable<T> = { -readonly [K in keyof T]: T[K] extends readonly (infer V)[] ? Mutable<V>[] : T[K] extends object ? Mutable<T[K]> : T[K] };
// Exact six-market/four-token synthetic scope. The financial and codec checks are real.
async function preparedExitFixture(pairIndex = 0,candidateKey:'cheap-history'='cheap-history',id=43n,selectedOwner=owner,
  packed=poolInputs.usesPackedPoolInputs(resolvePreparedDexScope(candidateKey).candidate)) {
  const owner=selectedOwner;
  const candidate = resolvePreparedDexScope(candidateKey).candidate, pair = candidate.pairs[pairIndex];
  const before: Mutable<PreparedPoolStoredState> = { graph: candidate.graph, marketId: pair.marketId, positionId: id,
    block: { number: 10n, hash }, market: { marketId: pair.marketId, canonicalId: BigInt(pair.canonicalId), registryRevision: 7n,
      marketRevision: 1n, enabled: true, token0: pair.tokens[0], token1: pair.tokens[1], engine: pair.engine, poolTerms: pair.poolTerms,
      companions: pair.companions.map(([role, address, runtimeHash]) => ({ role, address, runtimeHash })) },
    claim: empty(64), anchors: [], core: empty(149), markets: {}, claims: {}, c1: {}, ledgers: {}, escrows: {}, custody: {},
    nftOwners: {}, nftMinted: {}, ownerNftBalance: 1n, engines: {}, directories: {}, fixedSources: {}, counter: id, operation: 7n };
  before.core[11] = word(id); before.core[12] = word(7);
  candidate.pairs.forEach((p, k) => {
    const raw = empty(71); raw[0] = candidate.releaseId; raw[1] = p.marketId; raw[2] = word(BigInt(p.tokens[0])); raw[3] = word(BigInt(p.tokens[1]));
    before.markets[p.marketId] = raw; before.engines[p.marketId] = empty(46); before.c1[p.marketId] = empty(49); before.directories[p.marketId] = [];
    for (let i = 0; i < 7; i++) {
      const anchorId = k * 7 + i + 1, a = empty(64); a[0] = word(1); a[4] = word(2); a[62] = word(i);
      raw[18 + i] = word(anchorId); before.claims[String(anchorId)] = { marketId: p.marketId, words: a };
      before.nftOwners[String(anchorId)] = word(0); before.nftMinted[String(anchorId)] = word(0); if (k === pairIndex) before.anchors.push(a);
    }
  });
  Object.assign(before.claim, { 0: word(1), 4: word(1), 5: word(1), 6: word(1), 7: word(1), 13: context, 59: word(1) });
  before.claims[String(id)] = { marketId: pair.marketId, words: before.claim }; before.nftOwners[String(id)] = word(BigInt(owner)); before.nftMinted[String(id)] = word(1);
  candidate.tokens.forEach(([token]) => { before.ledgers[token] = empty(12); before.escrows[token] = empty(2); before.custody[token] = empty(4); });
  const amounts = { amount0: 200n, amount1: 100n, shares: 200n, totalShares: 400n, classId: 1n };
  const wallets = candidate.tokens.map(([token]) => ({ token, balance: 1000n, allowance: 0n }));
  const managed = structuredClone(before); managed.block = { number: 11n, hash: word(31) };
  Object.assign(managed.claim, { 4: word(2), 13: word(51), 60: word(101), 61: word(102) });
  managed.anchors.forEach(a => { a[4] = word(3); [8, 9, 10, 11].forEach((i, j) => { a[i] = word(100 + j); a[[14, 15, 18, 19][j]] = a[i]; }); });
  const snapshot = structuredClone(managed); snapshot.block = { number: 12n, hash: word(32) };
  for (let i = 14; i < 54; i++) if ((i - 14) % 4 >= 2) snapshot.claim[i] = word(i + 300);
  const paidWallets = wallets.map(v => ({ ...v, balance: v.balance + (v.token === pair.tokens[0] ? 100n : v.token === pair.tokens[1] ? 50n : 0n) }));
  const previewHash = word(701), withdrawalHash = word(702), snapshotHash = word(703);
  let current = before;
  const proofs = new Map<string, { block: typeof before.block; data: string; logs: { address: string; topics: string[]; data: string }[] }>([
    [txHash, { block: before.block, data: abi.encodeFunctionData('poolSnapshot', [id]), logs: [] }],
    [snapshotHash, { block: snapshot.block, data: abi.encodeFunctionData('poolSnapshot', [id]), logs: [] }]
  ]);
  const reader = { selectedState: vi.fn(async (_id?: bigint, _block?: typeof before.block) => structuredClone(current)), wallets: vi.fn(async () => structuredClone(current === before ? wallets : paidWallets)),
    canonical: vi.fn(async (hash: string) => { const p = proofs.get(hash); return p ? structuredClone(p) : null; }),
    issue: vi.fn(async (_id: bigint, kind: string, hash: string) => ({ kind, positionId: id, marketId: pair.marketId,
      block: current.block, transactionHash: hash, status: BigInt(current.claim[0]), context: current.claim[13], revisions: current.claim.slice(4, 8).map(BigInt),
      amounts: { ...amounts, shares: current === before ? 200n : 100n, totalShares: current === before ? 400n : 300n } })), current: vi.fn(async p => p) };
  // Count the full reads hidden inside the real reader's producer/current checks.
  const retained = new WeakMap<object, typeof before>();
  const issue = reader.issue.getMockImplementation()!;
  reader.issue.mockImplementation(async (...args) => {
    const producer = await issue(...args);
    retained.set(producer, await reader.selectedState(id, producer.block));
    return producer;
  });
  reader.current.mockImplementation(async (producer, block?: typeof before.block, reuse = false,
    onVerifiedState?: (state: typeof before) => void) => {
    const state = reuse ? retained.get(producer)! : await reader.selectedState(id, block);
    onVerifiedState?.(state); return producer;
  });
  mocks.reader.mockReturnValue(reader); const f = await fixture(candidateKey,owner);
  const original = f.provider.send.getMockImplementation()!;
  f.provider.send.mockImplementation(async (method, params) => {
    if (method === 'eth_getBlockByNumber') return { number: toBeHex(current.block.number), hash: current.block.hash };
    if (method === 'eth_getStorageAt') return pair.marketId;
    if (method === 'eth_call' && abi.parseTransaction({ data: params[0].data })?.name === 'poolPublicState')
      return abi.encodeFunctionResult('poolPublicState', [{ ...f.state, status: BigInt(current.claim[0]), positionRevision: BigInt(current.claim[4]),
        ownershipRevision: BigInt(current.claim[5]), lifecycleRevision: BigInt(current.claim[6]), context: BigInt(current.claim[0])===3n?context:current.claim[13] }]);
    if (method === 'eth_call') {
      const parsed=nftAbi.parseTransaction({data:params[0].data})!;
      return nftAbi.encodeFunctionResult(parsed.name,[parsed.name==='balanceOf'?0n:parsed.name==='getApproved'?toBeHex(0n,20):owner]);
    }
    return original(method, params);
  });
  f.provider.getTransactionReceipt.mockImplementation(async hash => ({ hash, blockHash: proofs.get(hash)!.block.hash, index: hash === previewHash ? 0 : 1 }));
  const request = { ...f.request, positionId: id, producerHash: txHash, minimums: [100n, 50n] as const };
  const preparePreview = async () => {
    const p = (await f.cap.prepareExitPreview(request))!;
    const ctx = computePoolExitPreviewContext(p.data, { chainId: BigInt(candidate.chainId), core: candidate.core, releaseId: candidate.releaseId,
      marketId: pair.marketId, owner, marketWords: before.markets[pair.marketId], anchors: before.anchors }, packed);
    proofs.set(previewHash, { block: before.block, data: p.data, logs: [{ address: candidate.core,
      ...previewAbi.encodeEventLog(previewAbi.getEvent('PoolExitPreviewed')!, [id, ctx, [100n, 50n, 100n, 100n, 1n, 2n].map(v => [1n, v])]) }] });
    return p;
  };
  const prepareWithdrawal = async () => {
    const preview = await preparePreview(); await preview.readResult(previewHash);
    const reissued = await issueCurrentDexPoolPositionCapability({ candidate: candidateKey } as never);
    const p = (await reissued.prepareAction(request))!;
    proofs.set(withdrawalHash, { block: managed.block, data: p.data, logs: pair.tokens.map((token, i) => ({ address: token,
      ...transfer.encodeEventLog(transfer.getEvent('Transfer')!, [candidate.core, owner, [999n, 0n], [1n, i ? 50n : 100n]]) })) });
    return { p, preview };
  };
  return { ...f, request, candidate, pair, reader, before, managed, snapshot, wallets, paidWallets, proofs,
    previewHash, withdrawalHash, snapshotHash, preparePreview, prepareWithdrawal, setState: (s: typeof before) => { current = s; } };
}
describe.runIf(transactionScopedSnapshots)('superseded snapshot recovery capability', () => {
  it('brands only a recovery result and retains no producer or private amounts', async () => {
    const f = await preparedExitFixture(0, 'cheap-history');
    const verify = vi.fn(async () => ({ claimStatus: 1n, revisions: [1n,1n,1n,1n], block: f.before.block,
      originalBlock: f.before.block, latestSnapshotBlock: f.snapshot.block }));
    Object.assign(f.reader, { verifySupersededSnapshot: verify });
    const result = await f.cap.verifySupersededPlainSnapshot(43n, txHash, f.snapshotHash);
    expect(verify).toHaveBeenCalledExactlyOnceWith(43n, txHash, f.snapshotHash);
    expect(result).toMatchObject({ action: 'snapshot-recovery', status: 'superseded-snapshot-recovery-only', transactionHash: txHash,
      latestSnapshotHash: f.snapshotHash, privateAccountingVerified: false, readyToSign: false });
    assertVerifiedSupersededPoolSnapshot(result, f.signer);
    expect(() => assertVerifiedSupersededPoolSnapshot(result, {})).toThrow();
    expect(() => assertVerifiedCurrentPoolSnapshot(result, f.signer)).toThrow();
    expect(() => assertCurrentPoolPositionPrepared(result, f.signer)).toThrow();
    expect(result).not.toHaveProperty('snapshot'); expect(result).not.toHaveProperty('producer'); expect(result).not.toHaveProperty('amounts');
    expect(f.reader.issue).not.toHaveBeenCalled(); expect(f.reader.current).not.toHaveBeenCalled();
    await expect(f.cap.readPosition(43n)).resolves.toMatchObject({ amounts: null });
  });
  it.each(['missing-proof','session'] as const)('rejects %s without branding a result', async fault => {
    const f = await preparedExitFixture(0, 'cheap-history');
    const verify = vi.fn(async () => { throw new Error('Missing newest snapshot proof'); });
    Object.assign(f.reader, { verifySupersededSnapshot: verify });
    if (fault === 'session') f.revoke();
    await expect(f.cap.verifySupersededPlainSnapshot(43n, txHash, f.snapshotHash)).rejects.toThrow();
    expect(verify).toHaveBeenCalledTimes(fault === 'missing-proof' ? 1 : 0);
  });
});
it('reads one full state per canonical block during one completed-preview restore', async () => {
  const f = await preparedExitFixture(); await f.preparePreview();
  const proof = f.proofs.get(f.previewHash)!;
  f.provider.getLogs.mockResolvedValue([{ ...proof.logs[0], transactionHash: f.previewHash,
    blockNumber: 10, blockHash: hash, index: 0, removed: false }]);
  f.reader.selectedState.mockClear(); mocks.small.mockClear(); mocks.wide.mockClear();
  await expect(f.cap.restoreExitPreview(f.request)).resolves.toMatchObject({ status: 'exit-preview-verified' });
  expect(f.reader.selectedState).toHaveBeenCalledTimes(1);
  expect(mocks.small).not.toHaveBeenCalled(); expect(mocks.wide).not.toHaveBeenCalled();
  f.reader.selectedState.mockClear();
  const { producerHash: _producerHash, ...cachedRequest } = f.request;
  await expect(f.cap.restoreExitPreview(cachedRequest)).resolves.toMatchObject({ status: 'exit-preview-verified' });
  expect(f.reader.selectedState).toHaveBeenCalledTimes(1);
});
it('keeps a separate historical state read when a current-candidate preview block differs', async () => {
  const profile = vi.spyOn(poolInputs, 'usesPackedPoolInputs').mockReturnValue(true);
  try {
    const f = await preparedExitFixture(0, 'cheap-history', 43n, owner, true); await f.preparePreview();
    const proof = f.proofs.get(f.previewHash)!, latest = structuredClone(f.before);
    latest.block = { number: 11n, hash: word(31) }; f.setState(latest);
    const issue = f.reader.issue.getMockImplementation()!;
    f.reader.issue.mockImplementation(async (...args) => {
      const producer = await issue(...args);
      producer.amounts.shares = 200n; producer.amounts.totalShares = 400n; return producer;
    });
    f.reader.selectedState.mockImplementation(async (_id, block) => structuredClone(block?.hash === hash ? f.before : latest));
    f.provider.getLogs.mockResolvedValue([{ ...proof.logs[0], transactionHash: f.previewHash,
      blockNumber: 10, blockHash: hash, index: 0, removed: false }]);
    f.reader.selectedState.mockClear();
    await expect(f.cap.restoreExitPreview(f.request)).resolves.toMatchObject({ status: 'exit-preview-verified' });
    expect(f.reader.selectedState.mock.calls.map(([, block]) => block)).toEqual([latest.block, f.before.block]);
  } finally { profile.mockRestore(); }
});
it.each([false, true])('restores a completed preview in a fresh signer session without another signature or transaction (packed %s)', async packed => {
  const profile = vi.spyOn(poolInputs, 'usesPackedPoolInputs').mockReturnValue(packed);
  try {
  const f = await preparedExitFixture(0, 'cheap-history', 43n, owner, packed), prepared = await f.preparePreview();
  await prepared.readResult(f.previewHash);
  const bind = mocks.issue.getMockImplementation()!;
  mocks.issue.mockImplementation(args => bind({ ...args, bindCapability: (context: object) =>
    args.bindCapability({ ...context, signer: { getUserOnboardInfo: () => ({ aesKey: 'fresh-session' }) } }) }));
  const cap = await issueCurrentDexPoolPositionCapability({ candidate: 'cheap-history' } as never);
  f.provider.getLogs.mockResolvedValue([{ ...f.proofs.get(f.previewHash)!.logs[0], transactionHash: f.previewHash,
    blockNumber: 10, blockHash: hash, index: 0, removed: false }]);
  mocks.small.mockClear(); mocks.wide.mockClear(); f.request.confirm.mockClear();
  await expect(cap.restoreExitPreview(f.request)).resolves.toMatchObject({ status: 'exit-preview-verified',
    transactionHash: f.previewHash, preview: { burnedShares: 100n, remainingShares: 100n }, readyToSign: false });
  expect(mocks.small).not.toHaveBeenCalled(); expect(mocks.wide).not.toHaveBeenCalled();
  expect(f.request.confirm).not.toHaveBeenCalled();
  f.request.confirm.mockResolvedValue(false);
  await expect(cap.prepareAction(f.request)).resolves.toBeNull();
  expect(f.request.confirm).toHaveBeenCalledOnce();
  } finally { profile.mockRestore(); }
});

it.each([false, true])('checks current preview commitment before unavailable historical state (stale %s)', async stale => {
  const profile = vi.spyOn(poolInputs, 'usesPackedPoolInputs').mockReturnValue(true);
  try {
  const f = await preparedExitFixture(0, 'cheap-history', 43n, owner, true); await f.preparePreview();
  const proof = f.proofs.get(f.previewHash)!;
  const current = structuredClone(f.before); current.block = { number: 11n, hash: toBeHex(31n, 32) };
  if (stale) current.anchors[0][8] = toBeHex(900n, 32);
  f.setState(current);
  f.provider.getLogs.mockResolvedValue([{ ...proof.logs[0], transactionHash: f.previewHash,
    blockNumber: 10, blockHash: hash, index: 0, removed: false }]);
  f.reader.selectedState.mockImplementation(async (...args: unknown[]) => {
    const block = args[1] as typeof current.block;
    if (block.hash === proof.block.hash) throw new Error('Historical state unavailable');
    return structuredClone(current);
  });
  f.reader.selectedState.mockClear();
  f.reader.wallets.mockClear(); mocks.small.mockClear(); mocks.wide.mockClear(); f.request.confirm.mockClear();
  await expect(f.cap.restoreExitPreview(f.request)).rejects.toThrow(stale ?
    'Completed exit preview is stale: Pool reserves changed.' : 'Historical state unavailable');
  expect(f.reader.selectedState).toHaveBeenCalledTimes(stale ? 1 : 2);
  expect(f.reader.selectedState).toHaveBeenNthCalledWith(1, f.request.positionId, current.block);
  expect(f.reader.wallets).not.toHaveBeenCalled();
  expect(mocks.small).not.toHaveBeenCalled(); expect(mocks.wide).not.toHaveBeenCalled();
  expect(f.request.confirm).not.toHaveBeenCalled();
  await expect(f.cap.prepareAction(f.request)).rejects.toThrow(/preview/i);
  } finally { profile.mockRestore(); }
});

it.each(['none', 'removed', 'bound', 'receipt', 'claim', 'fraction', 'state', 'wallet', 'reorg', 'lease'] as const)(
  'does not retain unsafe restored preview: %s', async fault => {
    const f = await preparedExitFixture(0), prepared = await f.preparePreview();
    await prepared.readResult(f.previewHash);
    const log = { ...f.proofs.get(f.previewHash)!.logs[0], transactionHash: f.previewHash,
      blockNumber: 10, blockHash: hash, index: 0, removed: fault === 'removed' };
    f.provider.getLogs.mockResolvedValue(fault === 'none' ? [] : fault === 'bound' ? Array(257).fill(log) : [log]);
    const proof = f.proofs.get(f.previewHash)!;
    if (fault === 'receipt') f.proofs.delete(f.previewHash);
    if (fault === 'claim') {
      const args = [...abi.decodeFunctionData('managePoolPosition', proof.data)]; args[0] = 44n;
      proof.data = abi.encodeFunctionData('managePoolPosition', args);
    }
    if (fault === 'state') {
      const changed = structuredClone(f.before); changed.operation++;
      changed.block = { number: 11n, hash: word(31) }; f.setState(changed);
      f.reader.selectedState.mockResolvedValueOnce(changed).mockResolvedValueOnce(f.before);
    }
    if (fault === 'wallet') {
      const changed = structuredClone(f.wallets); changed[0].balance++;
      f.reader.wallets.mockResolvedValueOnce(f.wallets).mockResolvedValueOnce(changed);
    }
    if (fault === 'reorg') f.reader.canonical.mockImplementation(async hash => {
      if (hash !== f.previewHash || !f.proofs.has(hash)) return structuredClone(f.proofs.get(hash) ?? null);
      f.proofs.delete(hash); return structuredClone(proof);
    });
    if (fault === 'lease') f.provider.getLogs.mockImplementation(async () => { f.revoke(); return [log]; });
    mocks.small.mockClear(); mocks.wide.mockClear();
    const result = f.cap.restoreExitPreview({ ...f.request, ...(fault === 'fraction' ? { fraction: [1n, 3n] as const } : {}) });
    if (fault === 'none') await expect(result).resolves.toBeNull(); else await expect(result).rejects.toThrow();
    expect(mocks.small).not.toHaveBeenCalled(); expect(mocks.wide).not.toHaveBeenCalled();
    if (fault !== 'lease') await expect(f.cap.prepareAction(f.request)).rejects.toThrow(/preview/i);
  });

it('restores only the latest completed preview, even when discovery is unordered', async () => {
  const f = await preparedExitFixture(), prepared = await f.preparePreview();
  const proof = f.proofs.get(f.previewHash)!;
  const log = { ...proof.logs[0], transactionHash: f.previewHash, blockNumber: 10, blockHash: hash, index: 1, removed: false };
  f.provider.getLogs.mockResolvedValue([{ ...log, transactionHash: word(999), index: 0 }, log]);
  await expect(f.cap.restoreExitPreview(f.request)).resolves.toMatchObject({ transactionHash: f.previewHash });
  expect(prepared.readyToSign).toBe(false);
});

it('uses one packed fraction and two full-width protected minima with isolated candidate selection', async () => {
  const profile = vi.spyOn(poolInputs, 'usesPackedPoolInputs').mockReturnValue(true);
  try {
    const f = await preparedExitFixture(0, 'cheap-history', 43n, owner, true), { p, preview } = await f.prepareWithdrawal();
    expect(mocks.small).not.toHaveBeenCalled();
    expect(mocks.wide.mock.calls.map(c => c[1])).toEqual([poolInputs.packPoolInputPair(1n, 2n), 100n, 50n]);
    expect(abi.decodeFunctionData('managePoolPosition', preview.data)[2]).toBe(11n);
    expect(abi.decodeFunctionData('managePoolPosition', p.data)[2]).toBe(12n);
    f.setState(f.managed);
    await expect(p.readResult(f.withdrawalHash)).resolves.toMatchObject({ status: 'remaining-proof-required', payouts: [100n, 50n], privateAccountingVerified: false });
    const paid = (await f.cap.prepareSnapshot({ positionId: 43n, confirm: async () => true }))!;
    expect(paid.replacementFrom).toBe(f.withdrawalHash);
    f.setState(f.snapshot);
    await expect(paid.readResult(f.snapshotHash)).resolves.toMatchObject({ privateAccountingVerified: true, snapshot: { amounts: { shares: 100n, totalShares: 300n } } });
  } finally { profile.mockRestore(); }
});
async function fixture(candidate:CurrentCheapDexCandidateKey='cheap-history',selectedOwner=owner){
  const owner=selectedOwner;
  const c=resolveCurrentCheapDexCandidate(candidate);
  vi.clearAllMocks();let active=true,aes='test-key',nftOwner=owner,recipientCode='0x';
  const signer={getUserOnboardInfo:()=>({aesKey:aes})};
  const guard=()=>{if(!active)throw new Error('Revoked session');};
  const state={status:1n,sourceId:0n,bucket0Id:0n,bucket1Id:0n,positionRevision:1n,ownershipRevision:1n,lifecycleRevision:1n,termsRevision:1n,context};
  const values=[200n,100n,200n,400n,0n,0n,0n,0n,0n,1n];
  const provider={send:vi.fn(async(method,params):Promise<unknown>=>{
    if(method==='eth_getBlockByNumber')return{number:'0xa',hash};
    if(method==='eth_getStorageAt')return resolvePreparedDexScope(candidate).candidate.pairs[4].marketId;
    if(method==='eth_getCode'){expect(params).toEqual([recipient,{blockHash:hash,requireCanonical:true}]);return recipientCode;}
    const [request,block]=params;expect(block).toEqual({blockHash:hash,requireCanonical:true});expect(request.from).toBe(owner);
    if(request.to===c.core){const parsed=abi.parseTransaction({data:request.data})!;
      if(parsed.name==='poolPublicState')return abi.encodeFunctionResult(parsed.name,[state]);
      return abi.encodeFunctionResult('poolSnapshot',[state.context,values.map((v,i)=>[[999n,BigInt(i)],[BigInt(i),v]])]);}
    return nftAbi.encodeFunctionResult('ownerOf',[nftOwner]);
  }),getTransaction:vi.fn(),getTransactionReceipt:vi.fn(),getLogs:vi.fn(async()=>[] as unknown[])};
  mocks.issue.mockImplementation(async args=>{expect(args.requirePrivacy).toBe(true);return args.bindCapability({signer,readProvider:provider,ownerAddress:owner,chainId:BigInt(c.chainId),assertCurrent:async()=>guard(),assertSnapshotCurrent:guard});});
  mocks.graph.mockImplementation(async({blockNumber,blockHash})=>({graph:c.graph,packageSha256:c.packageSha256,core:c.core,chainId:BigInt(c.chainId),genesisHash:c.genesisHash,block:{number:blockNumber,hash:blockHash}}));
  mocks.decrypt.mockImplementation((_,v)=>v.ciphertextLow);
  mocks.small.mockImplementation(async(_,v)=>({ciphertext:v,signature:`0x${'44'.repeat(65)}`}));
  mocks.wide.mockImplementation(async(_,v)=>({ciphertext:{ciphertextHigh:1n,ciphertextLow:v},signature:`0x${'44'.repeat(65)}`}));
  const cap=await issueCurrentDexPoolPositionCapability({candidate}as never);
  const request={positionId:8n,expectedContext:context,action:'withdraw' as const,fraction:[1n,2n]as const,minimums:[99n,49n]as const,confirm:vi.fn(async()=>true)};
  const mine=(data:string,to=c.core as string)=>{
    provider.getTransaction.mockResolvedValue({hash:txHash,chainId:BigInt(c.chainId),from:owner,to,value:0n,data,blockNumber:10,blockHash:hash});
    const receipt={hash:txHash,status:1,from:owner,to,blockNumber:10,blockHash:hash,logs:[]as{address:string;topics:string[];data:string}[]};provider.getTransactionReceipt.mockResolvedValue(receipt);return receipt;
  };
  return{cap,request,provider,state,values,signer,mine,revoke:()=>{active=false;},lock:()=>{aes='';},owner:(v:string)=>{nftOwner=v;},code:(v:string)=>{recipientCode=v;}};
}

it('reads the remaining CW-233 claim after NFT burn without a snapshot history lookup', async () => {
  const scope = resolvePreparedDexScope('cheap-history');
  const graph = 'ce0ed1021eb174ff07e651564200ae5962ea1c449ac0293cbbadb0aceba086c5';
  const candidate = {...scope.candidate, graph};
  const resolveCandidate = vi.spyOn(deployment, 'resolveCurrentCheapDexCandidate').mockReturnValue(candidate);
  const resolveScope = vi.spyOn(preparedScope, 'resolvePreparedDexScope').mockReturnValue({...scope, candidate});
  try {
    const f = await fixture();
    f.state.status = 4n;
    const positionId = 43n;
    const marketId = candidate.pairs[4].marketId;
    const coder = AbiCoder.defaultAbiCoder();
    const market = BigInt(keccak256(coder.encode(['bytes32', 'uint256'], [marketId, 1n])));
    const position = BigInt(keccak256(coder.encode(['uint256', 'uint256'], [positionId, market + 15n])));
    const original = f.provider.send.getMockImplementation()!;
    f.provider.send.mockImplementation(async (method, params) => {
      if (method === 'eth_getStorageAt' && params[1] === word(position + 12n)) return word(BigInt(owner));
      if (method === 'eth_getStorageAt' && params[1] === word(position + 64n)) return word(2n);
      return original(method, params);
    });
    f.provider.getLogs.mockRejectedValue(new Error('Snapshot history unavailable.'));
    await expect(f.cap.readPosition(positionId)).resolves.toMatchObject({
      positionId, status: 4n, graph, marketId, amounts: null, recoveryClaims: [false, true], readyToSign: false,
    });
    expect(f.provider.getLogs).not.toHaveBeenCalled();
    expect(f.provider.getTransaction).not.toHaveBeenCalled();
  } finally {
    resolveScope.mockRestore();
    resolveCandidate.mockRestore();
  }
});

it.each([0, 1] as const)('prepares just the selected CW-233 recovery leg %i and rechecks it before signing', async index => {
  const scope = resolvePreparedDexScope('cheap-history');
  const candidate = {...scope.candidate, graph: deployment.CW233_BUILD_2_GRAPH};
  const resolveCandidate = vi.spyOn(deployment, 'resolveCurrentCheapDexCandidate').mockReturnValue(candidate);
  const resolveScope = vi.spyOn(preparedScope, 'resolvePreparedDexScope').mockReturnValue({...scope, candidate});
  try {
    const f = await fixture();
    f.state.status = 4n;
    const positionId = 43n;
    const marketId = candidate.pairs[4].marketId;
    const coder = AbiCoder.defaultAbiCoder();
    const market = BigInt(keccak256(coder.encode(['bytes32', 'uint256'], [marketId, 1n])));
    const position = BigInt(keccak256(coder.encode(['uint256', 'uint256'], [positionId, market + 15n])));
    const original = f.provider.send.getMockImplementation()!;
    const paidBlock = {number: 11n, hash: word(31)};
    const marketTokens = candidate.pairs[4].tokens;
    const paidToken = marketTokens[index];
    const canonical = vi.fn();
    const remaining = 1n << BigInt(1 - index);
    let paidBalance = 107n;
    const wallets = vi.fn(async (block: {hash: string}, selected: string) => candidate.tokens.filter(([token]) => token === selected).map(([token]) => ({
      token, balance: token === paidToken && block.hash === paidBlock.hash ? paidBalance : 100n, allowance: 0n,
    })));
    mocks.reader.mockReturnValue({canonical, wallets});
    let claims = 3n;
    let reload = false;
    let historyError: unknown;
    f.provider.send.mockImplementation(async (method, params) => {
      if (method === 'eth_getBlockByNumber' && params[0] === 'latest' && reload) return {number: '0xb', hash: paidBlock.hash};
      if (method === 'eth_getBlockByNumber' && params[0] === '0xa') return {number: '0xa', hash};
      if (method === 'eth_getStorageAt' && params[2].blockHash === hash && historyError) throw historyError;
      if (method === 'eth_getStorageAt' && params[1] === word(position + 12n)) return word(BigInt(owner));
      if (method === 'eth_getStorageAt' && params[1] === word(position + 64n)) return word(params[2].blockHash === paidBlock.hash ? remaining : claims);
      if (method === 'eth_call' && params[1].blockHash === paidBlock.hash)
        return abi.encodeFunctionResult('poolPublicState', [{...f.state, positionRevision: 2n, context: word(51)}]);
      return original(method, params);
    });
    const confirm = vi.fn(async () => true);
    const prepared = await f.cap.prepareRecoveryClaim({positionId, expectedContext: context, tokenIndex: index, confirm});
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({positionId, token: candidate.pairs[4].tokens[index]}));
    expect(abi.decodeFunctionData('managePoolPosition', prepared!.data).toArray()).toEqual([positionId, context, 14n + BigInt(index), '0x']);
    expect(() => assertCurrentPoolPositionPrepared(prepared, f.signer)).not.toThrow();
    expect(mocks.wide).not.toHaveBeenCalled();
    await expect(prepared!.assertBeforeSend()).resolves.toBeUndefined();
    const payout = transfer.encodeEventLog(transfer.getEvent('Transfer')!, [candidate.core, owner, [1n, 7n], [1n, 7n]]);
    canonical.mockResolvedValue({block: paidBlock, data: prepared!.data, logs: [{address: paidToken, ...payout}]});
    await expect(prepared!.readResult(txHash)).resolves.toMatchObject({positionId, token: paidToken, payout: 7n, recoveryClaims: [index === 1, index === 0]});
    reload = true;
    await expect(f.cap.verifyRecoveryClaim({positionId, expectedContext: context, tokenIndex: index}, txHash))
      .resolves.toMatchObject({positionId, token: paidToken, payout: 7n, status: 'recovery-claim-verified'});
    expect(wallets.mock.calls.every(([, token]) => token === paidToken)).toBe(true);
    const beforePrune = wallets.mock.calls.length;
    const verify = () => f.cap.verifyRecoveryClaim({positionId, expectedContext: context, tokenIndex: index}, txHash);
    historyError = Object.assign(new Error('RPC failed'), {info: {error: {code: -32000, message: 'missing trie node'}}});
    await expect(verify()).resolves.toMatchObject({status: 'recovery-receipt-verified', privateAccountingVerified: false,
      payout: 7n, snapshot: {status: 4n, recoveryClaims: [index === 1, index === 0]}});
    expect(wallets.mock.calls).toHaveLength(beforePrune);
    historyError = new Error('RPC timed out');
    await expect(verify()).rejects.toThrow('RPC timed out');
    historyError = undefined;
    reload = false;
    paidBalance = 108n;
    await expect(prepared!.readResult(txHash)).rejects.toThrow('Pool recovery wallet accounting differs');
    canonical.mockResolvedValue({block: paidBlock, data: prepared!.data, logs: [{address: marketTokens[1 - index], ...payout}]});
    await expect(prepared!.readResult(txHash)).rejects.toThrow('Pool recovery token movement differs');
    claims = remaining;
    await expect(prepared!.assertBeforeSend()).rejects.toThrow('Selected Pool recovery claim is unavailable');
    expect(f.provider.getLogs).not.toHaveBeenCalled();
  } finally {
    resolveScope.mockRestore();
    resolveCandidate.mockRestore();
  }
});

it('keeps individual Pool recovery claims unavailable on the selected Build 13 graph', async () => {
  const f = await fixture();
  const confirm = vi.fn(async () => true);
  await expect(f.cap.prepareRecoveryClaim({positionId: 43n, expectedContext: context, tokenIndex: 0, confirm}))
    .rejects.toThrow('Unsupported Pool recovery action');
  expect(f.provider.send).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});

it.each(['confirmed', 'pruned', 'unexpected-payout', 'wallet-credit', 'missing-claim'] as const)('verifies CW-233 close-to-escrow: %s', async fault => {
  const scope = resolvePreparedDexScope('cheap-history');
  const candidate = {...scope.candidate, graph: deployment.CW233_BUILD_2_GRAPH};
  const resolveCandidate = vi.spyOn(deployment, 'resolveCurrentCheapDexCandidate').mockReturnValue(candidate);
  const resolveScope = vi.spyOn(preparedScope, 'resolvePreparedDexScope').mockReturnValue({...scope, candidate});
  try {
    const f = await fixture();
    const positionId = 43n;
    const pair = candidate.pairs[4];
    const coder = AbiCoder.defaultAbiCoder();
    const bucket = BigInt(keccak256(coder.encode(['bytes32', 'uint256'], [pair.marketId, 1n])));
    const position = BigInt(keccak256(coder.encode(['uint256', 'uint256'], [positionId, bucket + 15n])));
    const post = {number: 11n, hash: word(31)};
    const canonical = vi.fn();
    const wallets = vi.fn(async (block: {hash: string}, token: string) => [{token, allowance: 0n,
      balance: fault === 'wallet-credit' && token === pair.tokens[0] && block.hash === post.hash ? 101n : 100n}]);
    mocks.reader.mockReturnValue({canonical, wallets});
    const original = f.provider.send.getMockImplementation()!;
    let reload = false;
    f.provider.send.mockImplementation(async (method, params) => {
      if (method === 'eth_getBlockByNumber' && params[0] === 'latest' && reload) return {number: '0xb', hash: post.hash};
      if (method === 'eth_getStorageAt' && reload && params[2].blockHash === hash) throw new Error('missing trie node');
      if (method === 'eth_getStorageAt' && params[1] === word(position + 12n)) return word(BigInt(owner));
      if (method === 'eth_getStorageAt' && params[1] === word(position + 64n)) return word(fault === 'missing-claim' ? 1n : 3n);
      if (method === 'eth_call' && params[1].blockHash === post.hash)
        return abi.encodeFunctionResult('poolPublicState', [{...f.state, status: 4n, positionRevision: 2n, lifecycleRevision: 2n, context: word(51)}]);
      return original(method, params);
    });
    const prepared = (await f.cap.prepareAction({positionId, expectedContext: context, action: 'close-to-escrow',
      minimums: [80n, 40n], confirm: async () => true}))!;
    const payload = abi.decodeFunctionData('managePoolPosition', prepared.data);
    expect(payload.toArray().slice(0, 3)).toEqual([positionId, context, 13n]);
    expect(mocks.wide.mock.calls.map(args => args[1])).toEqual([80n, 40n]);
    expect(() => assertCurrentPoolPositionPrepared(prepared, f.signer)).not.toThrow();
    const nft = candidate.companions.find(([role]) => role === 'ChainWhisperDexPositionNFT')![1];
    const logs = [{address: nft, ...nftAbi.encodeEventLog(nftAbi.getEvent('Transfer')!, [owner, toBeHex(0n, 20), positionId])}];
    if (fault === 'unexpected-payout') logs.push({address: pair.tokens[0],
      ...transfer.encodeEventLog(transfer.getEvent('Transfer')!, [candidate.core, owner, [1n, 7n], [1n, 7n]])});
    canonical.mockResolvedValue({block: post, data: prepared.data, logs});
    if (fault === 'confirmed') {
      await expect(prepared.readResult(txHash)).resolves.toMatchObject({positionId, action: 'close-to-escrow',
        status: 'close-to-escrow-verified', snapshot: {status: 4n, recoveryClaims: [true, true]}});
      await expect(f.cap.verifyEscrowClose({positionId, expectedContext: context, data: prepared.data}, txHash))
        .resolves.toMatchObject({status: 'close-to-escrow-verified'});
    } else if (fault === 'pruned') {
      reload = true;
      await expect(f.cap.verifyEscrowClose({positionId, expectedContext: context, data: prepared.data}, txHash))
        .resolves.toMatchObject({status: 'recovery-receipt-verified', privateAccountingVerified: false,
          snapshot: {status: 4n, recoveryClaims: [true, true]}});
      expect(wallets).not.toHaveBeenCalled();
    } else await expect(prepared.readResult(txHash)).rejects.toThrow(fault === 'missing-claim' ? 'close-to-escrow state' : 'close-to-escrow moved');
  } finally {
    resolveScope.mockRestore();
    resolveCandidate.mockRestore();
  }
});

describe('active snapshot final signing baseline',()=>{
  afterEach(()=>vi.unstubAllGlobals());
  it('defers the full post-review snapshot baseline to the final signing check',async()=>{
    const f=await preparedExitFixture(4,'cheap-history',56n);
    let stateReads=0,walletReads=0;
    const prepared=(await f.cap.prepareSnapshot({positionId:56n,confirm:async()=>{
      stateReads=f.reader.selectedState.mock.calls.length;walletReads=f.reader.wallets.mock.calls.length;return true;
    }}))!;
    expect(f.reader.selectedState).toHaveBeenCalledTimes(stateReads);
    expect(f.reader.wallets).toHaveBeenCalledTimes(walletReads);
    await prepared.assertBeforeSend();
    expect(f.reader.selectedState).toHaveBeenCalledTimes(stateReads+1);
    expect(f.reader.wallets).toHaveBeenCalledTimes(walletReads+1);
  });
  it('retains the completed snapshot source when the App issues a new capability for the next refresh',async()=>{
    const f=await preparedExitFixture(4,'cheap-history',56n);
    const first=(await f.cap.prepareSnapshot({positionId:56n,confirm:async()=>true}))!;
    if(!('sealBeforeSend'in first))throw new Error('Expected prepared snapshot');
    first.sealBeforeSend();
    await first.readResult(txHash);
    const nextCapability=await issueCurrentDexPoolPositionCapability({candidate:'cheap-history'}as never);
    const next=await nextCapability.prepareSnapshot({positionId:56n,confirm:async()=>true});
    expect(next).toMatchObject({positionId:56n,replacementFrom:txHash});
  });
  it.each(['signer','owner','position'] as const)('does not reuse a completed snapshot source across %s scope',async scope=>{
    const first=await preparedExitFixture(4,'cheap-history',56n);
    const paid=(await first.cap.prepareSnapshot({positionId:56n,confirm:async()=>true}))!;
    if(!('sealBeforeSend'in paid))throw new Error('Expected prepared snapshot');
    paid.sealBeforeSend();await paid.readResult(txHash);
    const candidate='cheap-history',id=scope==='position'?57n:56n;
    await preparedExitFixture(4,candidate,id,scope==='owner'?recipient:owner);
    if(scope!=='signer'){
      const issue=mocks.issue.getMockImplementation()!;
      mocks.issue.mockImplementation(args=>issue({...args,bindCapability:(context:{signer:typeof first.signer})=>args.bindCapability({...context,signer:first.signer})}));
    }
    const nextCapability=await issueCurrentDexPoolPositionCapability({candidate}as never);
    expect((await nextCapability.prepareSnapshot({positionId:id,confirm:async()=>true}))!.replacementFrom).toBeUndefined();
  });
  it('does not retain a snapshot source after failed private accounting',async()=>{
    const f=await preparedExitFixture(4,'cheap-history',56n);
    const paid=(await f.cap.prepareSnapshot({positionId:56n,confirm:async()=>true}))!;
    if(!('sealBeforeSend'in paid))throw new Error('Expected prepared snapshot');
    paid.sealBeforeSend();f.reader.issue.mockRejectedValueOnce(new Error('Invalid snapshot owner envelope'));
    await expect(paid.readResult(txHash)).rejects.toThrow('owner envelope');
    const nextCapability=await issueCurrentDexPoolPositionCapability({candidate:'cheap-history'}as never);
    expect((await nextCapability.prepareSnapshot({positionId:56n,confirm:async()=>true}))!.replacementFrom).toBeUndefined();
  });
  it('prepares position54 after shared state changes during review without treating the review as a financial quote',async()=>{
    const f=await preparedExitFixture(4,'cheap-history',54n);
    const prepared=await f.cap.prepareSnapshot({positionId:54n,confirm:async()=>{
      f.before.core[58]=word(9); f.before.core[98]=word(10);
      f.before.operation++;f.before.core[12]=word(f.before.operation);
      f.wallets[0].balance++;f.wallets[1].allowance++;
      return true;
    }});
    expect(prepared).toMatchObject({positionId:54n,action:'snapshot',readyToSign:false});
    expect(f.reader.issue).not.toHaveBeenCalled();
  });
  it.each(['owner','ownership-revision','lifecycle-revision','status','market','wallet-scope','lease'] as const)('rejects %s changes before the fresh baseline',async fault=>{
    const f=await preparedExitFixture(4,'cheap-history',54n);
    await expect((async()=>{const prepared=await f.cap.prepareSnapshot({positionId:54n,confirm:async()=>{
      if(fault==='owner'){
        const original=f.provider.send.getMockImplementation()!;
        f.provider.send.mockImplementation(async(method,params)=>method==='eth_call'&&params[0].data===nftAbi.encodeFunctionData('ownerOf',[54n])?
          nftAbi.encodeFunctionResult('ownerOf',[recipient]):original(method,params));
      }
      if(fault==='ownership-revision')f.before.claim[5]=word(2);
      if(fault==='lifecycle-revision')f.before.claim[6]=word(2);
      if(fault==='status')f.before.claim[0]=word(4);
      if(fault==='market'){
        const original=f.provider.send.getMockImplementation()!;
        f.provider.send.mockImplementation(async(method,params)=>method==='eth_getStorageAt'?word(0):original(method,params));
      }
      if(fault==='wallet-scope')f.wallets.pop();
      if(fault==='lease')f.revoke();
      return true;
    }});await prepared!.assertBeforeSend();})()).rejects.toThrow();
    expect(f.reader.issue).not.toHaveBeenCalled();
  });
  it('does not verify a snapshot before the sender seals its baseline',async()=>{
    const f=await preparedExitFixture(4,'cheap-history',54n);
    const prepared=(await f.cap.prepareSnapshot({positionId:54n,confirm:async()=>true}))!;
    await expect(prepared.readResult(f.snapshotHash)).rejects.toThrow('signing baseline was not sealed');
    expect(f.reader.issue).not.toHaveBeenCalled();
  });
  it.each(['success','post-c1','post-wallet','unknown-send','reload'] as const)('runs real position54 preparation, submission and recovery under49 hold: %s',async fault=>{
    const owner=CURRENT_APP_POOL_ENGINEERING_OWNERS[0],f=await preparedExitFixture(4,'cheap-history',54n,owner);
    const oldHash=word(801),newHash=f.snapshotHash,oldBlock={number:9n,hash:word(809)};
    const snapshotAbi=new Interface(['event PoolSnapshotRefreshed(uint256 indexed positionId,bytes32 context,(uint256 ciphertextHigh,uint256 ciphertextLow)[10] userValues)']);
    const log=(id:bigint)=>({address:f.candidate.core,...snapshotAbi.encodeEventLog(snapshotAbi.getEvent('PoolSnapshotRefreshed')!,[id,context,Array.from({length:10},()=>[1n,2n])])});
    const oldData=abi.encodeFunctionData('poolSnapshot',[49n]);
    const original=JSON.stringify({version:1,chainId:f.candidate.chainId,owner,core:f.candidate.core,graph:`0x${f.candidate.graph}`,phase:'pool-snapshot',nonce:7,txHash:oldHash,callHash:keccak256(oldData),verificationBlocked:true});
    const values=new Map([[CURRENT_DEX_PENDING_ATTEMPT_KEY,original]]);
    vi.stubGlobal('window',{sessionStorage:{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v),removeItem:(k:string)=>values.delete(k)}});
    const prepared=(await f.cap.prepareSnapshot({positionId:54n,confirm:async()=>{f.before.core[58]=word(1);return true;}}))!;
    assertCurrentPoolPositionPrepared(prepared,f.signer);
    const oldTx={chainId:BigInt(f.candidate.chainId),from:owner,to:f.candidate.core,data:oldData,value:0n,nonce:7,gasLimit:30_000_000n,gasPrice:50_000_000n,hash:oldHash,blockNumber:9,blockHash:oldBlock.hash};
    let freshTx:Record<string,unknown>|null=null;
    const transport={assertCurrent:async()=>prepared.assertCurrent(),verifyCanonicalInclusion:vi.fn(async()=>{}),
      readHead:async()=>({...f.before.block,timestamp:100n,gasLimit:120_000_000n}),readNonce:async()=>8,
      readBlockHash:async(n:number)=>n===9?oldBlock.hash:f.before.block.hash,
      readNativeResources:async(head:unknown)=>({head,owner,chainId:BigInt(f.candidate.chainId),latestNonce:8,pendingNonce:8,baseFeePerGas:1n,gasPrice:50_000_000n,balance:10n**18n,code:'0x'}),
      estimateGas:vi.fn(async()=>{f.before.core[98]=word(2);return 1_000_000n;}),
      readTransaction:async(hash:string)=>hash===oldHash?oldTx:freshTx,
      waitForReceipt:async(hash:string)=>({hash,status:1,from:owner,to:f.candidate.core,blockNumber:hash===oldHash?9:11,blockHash:hash===oldHash?oldBlock.hash:f.before.block.hash,logs:[log(hash===oldHash?49n:54n)]}),
      send:vi.fn(async(request:Record<string,unknown>)=>{
        expect(values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY)).toBe(original);
        expect(request).toMatchObject({nonce:8,data:abi.encodeFunctionData('poolSnapshot',[54n]),gasLimit:30_000_000n});
        if(fault==='unknown-send')throw new Error('Synthetic unknown send');
        f.before.block={number:11n,hash:word(811)};f.before.claim[16]=word(919);
        if(fault==='post-c1')f.before.core[58]=word(999);
        if(fault==='post-wallet')f.wallets[0].balance++;
        f.proofs.set(newHash,{data:prepared.data,block:f.before.block,logs:[log(54n)]});
        freshTx={...request,hash:newHash,blockNumber:11,blockHash:f.before.block.hash};return {...request,hash:newHash};
      })};
    const make=(signer:object=f.signer)=>createCurrentPoolPositionSubmissionAdapter({signer,ownerAddress:owner,chainId:BigInt(f.candidate.chainId),candidate:'cheap-history',transport:transport as never,attest:async()=>{},now:()=>100n});
    const adapter=make();
    if(fault==='unknown-send')await expect(adapter.submitPoolPositionAction(prepared,undefined,{refreshHeldSnapshot:true})).rejects.toThrow('Synthetic unknown send');
    else {
      const sent=await adapter.submitPoolPositionAction(prepared,undefined,{refreshHeldSnapshot:true});
      if(fault==='success')expect(await sent.recover()).toMatchObject({positionId:54n,status:'active-snapshot-verified'});
      else if(fault==='reload'){
        const reloaded=make({});expect(await reloaded.recoverCurrentPreparedPoolPositionResult()).toBeNull();
        expect(await reloaded.recoverPendingPoolPositionAttempt()).toMatchObject({positionId:54n,independentRefresh:true,privateAccountingVerified:false});
      }else {
        await expect(prepared.assertBeforeSend()).rejects.toThrow();
        if(transactionScopedSnapshots)expect(await sent.recover()).toMatchObject({positionId:54n,status:'active-snapshot-verified',privateAccountingVerified:false});
        else await expect(sent.recover()).rejects.toThrow(fault==='post-c1'?'financial state':'wallet balances');
      }
    }
    expect(values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY)).toBe(original);
    expect(values.has(CURRENT_POOL_REFRESH_ATTEMPT_KEY)).toBe(fault!=='success'&&!(transactionScopedSnapshots&&['post-c1','post-wallet'].includes(fault)));
    await expect(adapter.submitPoolPositionAction(prepared,undefined,{refreshHeldSnapshot:true})).rejects.toThrow();
    expect(transport.send).toHaveBeenCalledOnce();
  });
});

describe('current owner Pool inventory capability',()=>{
  beforeEach(()=>resetOwnedPositionBurnHistory());
  const mapping=(key:bigint|string,root:bigint,type='uint256')=>keccak256(AbiCoder.defaultAbiCoder().encode([type,'uint256'],[key,root]));
  async function inventoryFixture(key:'cheap-history'='cheap-history'){
    const f=await fixture(key),candidate=resolvePreparedDexScope(key).candidate;
    const nft=candidate.companions.find(([role])=>role==='ChainWhisperDexPositionNFT')![1], original=f.provider.send.getMockImplementation()!;
    f.provider.send.mockImplementation(async(method,params)=>{
      if(method==='eth_getStorageAt'){
        if(params[0]===candidate.core&&BigInt(params[1])===11n)return word(45);
        if(params[0]===nft&&params[1]===mapping(owner,3n,'address'))return word(2);
        if(params[0]===nft&&[mapping(43n,2n),mapping(45n,2n)].includes(params[1]))return word(BigInt(owner));
        return word(0);
      }
      if(method==='eth_call'&&params[0].to===candidate.core){
        const parsed=abi.parseTransaction({data:params[0].data})!;
        if(parsed.name==='poolPublicState'&&parsed.args[0]===45n)return abi.encodeFunctionResult('poolPublicState',[{...f.state,status:0n,positionRevision:0n,ownershipRevision:0n,lifecycleRevision:0n,termsRevision:0n}]);
      }
      return original(method,params);
    });return f;
  }
  it.each(['cheap-history']as const)('lists %s Pool claims and excludes owned Limits without private snapshots or signing',async key=>{
    const f=await inventoryFixture(key),result=await f.cap.readOwnedPositions();
    expect(result.complete).toBe(true);expect(result.positions).toMatchObject([{positionId:43n,status:1n,context}]);
    expect(mocks.decrypt).not.toHaveBeenCalled();expect(mocks.reader).not.toHaveBeenCalled();expect(mocks.small).not.toHaveBeenCalled();expect(mocks.wide).not.toHaveBeenCalled();
  });
  it('lists a burned claim as closed only for the owner in the burn event',async()=>{
    const f=await inventoryFixture('cheap-history'),candidate=resolvePreparedDexScope('cheap-history').candidate;
    const nft=candidate.companions.find(([name])=>name==='ChainWhisperDexPositionNFT')![1];
    const height=Number(candidate.attestationBlock.number)+1,original=f.provider.send.getMockImplementation()!;
    f.provider.send.mockImplementation(async(method,params)=>{
      if(method==='eth_getBlockByNumber')return {number:'0x'+height.toString(16),hash};
      if(method==='eth_call'&&params[0].to===candidate.core&&abi.parseTransaction({data:params[0].data})?.args[0]===55n)
        return abi.encodeFunctionResult('poolPublicState',[{...f.state,status:4n}]);
      return original(method,params);
    });
    const burn=(from:string)=>({...nftAbi.encodeEventLog(nftAbi.getEvent('Transfer')!,[from,'0x'+'00'.repeat(20),55n]),
      address:nft,blockNumber:height,removed:false});
    f.provider.getLogs.mockResolvedValue([burn(owner)]);
    expect((await f.cap.readOwnedPositions()).positions).toMatchObject([{positionId:43n,status:1n},{positionId:55n,status:4n}]);
    f.provider.getLogs.mockResolvedValue([burn(recipient)]);resetOwnedPositionBurnHistory();
    await expect(f.cap.readOwnedPositions()).rejects.toThrow();
  });
  it('reads burn history incrementally from the last canonical block (CW-140.04)',async()=>{
    const f=await inventoryFixture('cheap-history'),candidate=resolvePreparedDexScope('cheap-history').candidate;
    const nft=candidate.companions.find(([name])=>name==='ChainWhisperDexPositionNFT')![1],origin=Number(candidate.attestationBlock.number);
    let height=origin+1;const original=f.provider.send.getMockImplementation()!;
    f.provider.send.mockImplementation(async(method,params)=>{
      if(method==='eth_getBlockByNumber')return {number:typeof params[0]==='string'&&params[0].startsWith('0x')?params[0]:'0x'+height.toString(16),hash};
      if(method==='eth_call'&&params[0].to===candidate.core&&abi.parseTransaction({data:params[0].data})?.args[0]===55n)
        return abi.encodeFunctionResult('poolPublicState',[{...f.state,status:4n}]);
      return original(method,params);
    });
    const burn={...nftAbi.encodeEventLog(nftAbi.getEvent('Transfer')!,[owner,'0x'+'00'.repeat(20),55n]),address:nft,blockNumber:height,removed:false};
    f.provider.getLogs.mockResolvedValueOnce([burn]);
    expect((await f.cap.readOwnedPositions()).positions.map(p=>p.positionId)).toEqual([43n,55n]);
    expect((f.provider.getLogs.mock.calls.slice(-1)[0] as unknown[])[0]).toMatchObject({fromBlock:origin,toBlock:origin+1});
    height=origin+5;f.provider.getLogs.mockResolvedValueOnce([]);
    expect((await f.cap.readOwnedPositions()).positions.map(p=>p.positionId)).toEqual([43n,55n]);
    expect((f.provider.getLogs.mock.calls.slice(-1)[0] as unknown[])[0]).toMatchObject({fromBlock:origin+2,toBlock:origin+5});
  });
  it.each(['ownership','pool-state','reorg','privacy'] as const)('rejects %s change and returns no stale owner list',async fault=>{
    const f=await inventoryFixture(),original=f.provider.send.getMockImplementation()!;
    if(fault==='ownership')f.owner(recipient);
    if(fault==='pool-state')f.state.sourceId=1n;
    if(fault==='privacy')f.lock();
    if(fault==='reorg')f.provider.send.mockImplementation(async(method,params)=>method==='eth_getBlockByNumber'&&params[0]!=='latest'?{number:'0xa',hash:word(999)}:original(method,params));
    await expect(f.cap.readOwnedPositions()).rejects.toThrow();
  });
});

describe.each(['cheap-history']as const)('%s received prepared Pool owner access',candidateKey=>{
  const exitFixture=(pair=0)=>preparedExitFixture(pair,candidateKey);
  it('reads only owned pending metadata before privacy activation without a creator producer',async()=>{
    const f=await exitFixture();f.before.claim[0]=word(3);
    const result=await f.cap.readPosition(43n);
    expect(result).toMatchObject({positionId:43n,status:3n,amounts:null,marketId:f.pair.marketId,poolTokens:f.pair.tokens,readyToSign:false});
    expect(f.reader.issue).not.toHaveBeenCalled();expect(f.reader.current).not.toHaveBeenCalled();expect(mocks.decrypt).not.toHaveBeenCalled();
  });
  it('does not reinterpret a creator receipt as recipient privacy authority',async()=>{
    const f=await exitFixture();f.before.claim[0]=word(3);
    await expect(f.cap.readPosition(43n,{producerHash:txHash})).rejects.toThrow('Activate');
    expect(f.reader.issue).not.toHaveBeenCalled();expect(mocks.decrypt).not.toHaveBeenCalled();
  });
});

describe.each(['cheap-history']as const)('%s prepared Pool ownership lifecycle',candidateKey=>{
  const exitFixture=(pair=0)=>preparedExitFixture(pair,candidateKey);
  async function transferred(){
    const f=await exitFixture(),request={positionId:43n,expectedContext:context,action:'transfer' as const,recipient,producerHash:txHash,confirm:async()=>true};
    const p=(await f.cap.prepareAction(request))!,nft=p.to,after=structuredClone(f.before);
    after.block=f.managed.block;after.claim[0]=word(3);for(const i of [4,5,6])after.claim[i]=word(2);
    after.claim[13]=word(0);after.nftOwners['43']=word(BigInt(recipient));after.ownerNftBalance=0n;
    f.paidWallets.forEach((v,i)=>{v.balance=f.wallets[i].balance;});f.setState(after);
    const tx={hash:txHash,chainId:BigInt(f.candidate.chainId),from:owner,to:nft,value:0n,data:p.data,nonce:1,gasLimit:10_000_000n,
      blockNumber:11,blockHash:after.block.hash};
    const receipt={hash:txHash,status:1,from:owner,to:nft,blockNumber:11,blockHash:after.block.hash,
      logs:[{address:nft,...nftAbi.encodeEventLog(nftAbi.getEvent('Transfer')!,[owner,recipient,43n])}]};
    f.provider.getTransaction.mockResolvedValue(tx);f.provider.getTransactionReceipt.mockResolvedValue(receipt);
    const original=f.provider.send.getMockImplementation()!;
    let approval=toBeHex(0n,20),balance=1n,reorg=false;
    f.provider.send.mockImplementation(async(method,params)=>{
      if(method==='eth_getCode')return '0x';
      if(method==='eth_getBlockByNumber')return{number:'0xb',hash:reorg?word(999):after.block.hash,transactions:[txHash]};
      if(method==='eth_getTransactionByHash')return{...tx,chainId:`0x${tx.chainId.toString(16)}`,value:'0x0',input:tx.data,nonce:'0x1',gas:`0x${tx.gasLimit.toString(16)}`,blockNumber:'0xb',transactionIndex:'0x0'};
      if(method==='eth_getTransactionReceipt')return{...receipt,transactionHash:txHash,status:'0x1',blockNumber:'0xb',transactionIndex:'0x0'};
      if(method==='eth_call'&&params[0].to===nft){const parsed=nftAbi.parseTransaction({data:params[0].data})!;
        return nftAbi.encodeFunctionResult(parsed.name,[parsed.name==='ownerOf'?recipient:parsed.name==='getApproved'?approval:balance]);}
      return original(method,params);
    });
    return{...f,p,after,tx,receipt,badApproval:()=>{approval=recipient;},badBalance:()=>{balance=2n;},reorg:()=>{reorg=true;}};
  }
  it('authenticates transfer, checks exact NFT and economic state and revokes the old private producer',async()=>{
    const f=await transferred();expect(await f.p.readResult(txHash)).toMatchObject({action:'transfer',recipient,privateAccountingVerified:true});
    await expect(f.cap.readPosition(43n,{producerHash:txHash})).rejects.toThrow('does not own');expect(f.reader.issue).toHaveBeenCalledTimes(1);
  });
  it.each(['approval','balance','shares','wallet','event','call','reorg','privacy'] as const)('rejects %s in confirmed prepared transfer',async fault=>{
    const f=await transferred();
    if(fault==='approval')f.badApproval();if(fault==='balance')f.badBalance();if(fault==='shares')f.after.claim[60]=word(99);
    if(fault==='wallet')f.paidWallets[0].balance++;if(fault==='event')f.receipt.logs.push(f.receipt.logs[0]);if(fault==='call')f.tx.data+='00';
    if(fault==='reorg')f.reorg();if(fault==='privacy')f.lock();
    await expect(f.p.readResult(txHash)).rejects.toThrow();
  });
  it('prepares an exact transfer with no token funding',async()=>{
    const f=await exitFixture(),request={positionId:43n,expectedContext:context,action:'transfer' as const,recipient,producerHash:txHash,confirm:vi.fn(async()=>true)};
    const prepared=(await f.cap.prepareAction(request))!;
    expect(prepared).toMatchObject({action:'transfer',recipient,to:f.candidate.companions.find(([role])=>role==='ChainWhisperDexPositionNFT')![1],value:0n});
    expect(nftAbi.decodeFunctionData('safeTransferFrom',prepared.data)).toEqual(expect.arrayContaining([owner,recipient,43n]));
    expect(mocks.small).not.toHaveBeenCalled();expect(mocks.wide).not.toHaveBeenCalled();
  });
  it.each(['activate','resume'] as const)('prepares public-context %s without encrypted inputs',async action=>{
    const f=await exitFixture();f.before.claim[0]=word(action==='activate'?3:2);
    if(action==='activate')f.before.claim[13]=word(0);
    const prepared=(await f.cap.prepareAction({positionId:43n,expectedContext:context,action,confirm:async()=>true}))!;
    expect(prepared).toMatchObject({action,to:f.candidate.core,value:0n,recipient:null});
    expect([...abi.decodeFunctionData('managePoolPosition',prepared.data)]).toEqual([43n,context,action==='activate'?6n:5n,'0x']);
    expect(mocks.small).not.toHaveBeenCalled();expect(mocks.wide).not.toHaveBeenCalled();
  });
  it.each(['activate','resume'] as const)('checks %s and uses its private owner producer without another paid snapshot',async action=>{
    const f=await exitFixture();f.before.claim[0]=word(action==='activate'?3:2);
    if(action==='activate')f.before.claim[13]=word(0);
    const prepared=(await f.cap.prepareAction({positionId:43n,expectedContext:context,action,confirm:async()=>true}))!;
    const after=structuredClone(f.before);after.block=f.managed.block;after.claim[0]=word(action==='activate'?2:1);
    after.claim[4]=word(2);after.claim[6]=word(2);for(let i=13;i<54;i++)after.claim[i]=word(1000+i);
    f.paidWallets.forEach((v,i)=>{v.balance=f.wallets[i].balance;});
    f.proofs.set(f.withdrawalHash,{block:after.block,data:prepared.data,logs:[]});f.setState(after);
    expect(await prepared.readResult(f.withdrawalHash)).toMatchObject({action,status:'owner-action-verified',privateAccountingVerified:true,
      snapshot:{status:action==='activate'?2n:1n,producerKind:action}});
    expect(f.reader.issue).toHaveBeenCalledWith(43n,action,f.withdrawalHash,prepared.data);
    expect(await f.cap.readPosition(43n)).toMatchObject({producerKind:action});
    expect(mocks.wide).not.toHaveBeenCalled();expect(mocks.small).not.toHaveBeenCalled();
    after.custody[f.candidate.tokens[0][0]][0]=word(99);
    await expect(prepared.readResult(f.withdrawalHash)).rejects.toThrow('protected economic');
  });
  it.each(['wrong-status','wrong-context','recipient-contract','review-state','review-wallet','revoked'] as const)('stops %s before preparing a Pool ownership send',async fault=>{
    const f=await exitFixture(),request={positionId:43n,expectedContext:fault==='wrong-context'?word(99):context,
      action:(fault==='wrong-status'?'activate':'transfer') as 'activate'|'transfer',
      ...(fault==='wrong-status'?{}:{recipient,producerHash:txHash}),confirm:async()=>{
        if(fault==='review-state')f.before.core[9]=word(99);if(fault==='review-wallet')f.wallets[0].balance++;return true;
      }};
    if(fault==='recipient-contract')f.code('0x6000');if(fault==='revoked')f.revoke();
    await expect(f.cap.prepareAction(request)).rejects.toThrow();expect(mocks.wide).not.toHaveBeenCalled();expect(mocks.small).not.toHaveBeenCalled();
  });
});

describe.each(['cheap-history']as const)('%s exit preview and exact withdrawal owner proof', candidateKey => {
  const exitFixture=(pair=0)=>preparedExitFixture(pair,candidateKey);
  it('orders a verification snapshot by its receipt block while accounting uses a later current state',async()=>{
    const f=await exitFixture(),{p}=await f.prepareWithdrawal();f.setState(f.managed);await p.readResult(f.withdrawalHash);
    const paid=(await f.cap.prepareSnapshot({positionId:43n,confirm:async()=>true}))!;f.setState(f.snapshot);
    const issue=f.reader.issue.getMockImplementation()!;
    f.reader.issue.mockImplementation(async(...args)=>({...await issue(...args),block:{number:13n,hash:word(999)}}));
    expect(await paid.readResult(f.snapshotHash)).toMatchObject({privateAccountingVerified:true});
  });
  it.each([0, 1, 2, 3, 4, 5])('retains exact encrypted fraction and verifies remaining snapshot on pair %i', async pair => {
    const f = await exitFixture(pair), { p, preview } = await f.prepareWithdrawal();
    assertCurrentPoolPositionPrepared(preview, f.signer); assertCurrentPoolPositionPrepared(p, f.signer);
    const first = abi.decodeFunctionData('managePoolPosition', preview.data), second = abi.decodeFunctionData('managePoolPosition', p.data);
    expect(first[2]).toBe(11n); expect(second[2]).toBe(12n);
    const small = 'tuple(uint256 ciphertext,bytes signature)', wide = 'tuple(tuple(uint256 ciphertextHigh,uint256 ciphertextLow) ciphertext,bytes signature)';
    const packed=poolInputs.usesPackedPoolInputs(f.candidate),fractionType=packed?wide:`${small}[2]`;
    const a = AbiCoder.defaultAbiCoder().decode([fractionType], first[3]), b = AbiCoder.defaultAbiCoder().decode(['bytes32', fractionType, `${wide}[2]`], second[3]);
    expect(b[1]).toEqual(a[0]); expect(mocks.small).toHaveBeenCalledTimes(packed?0:2);
    const inputs=packed?mocks.wide.mock.calls.slice(0,1):mocks.small.mock.calls;
    expect(inputs.map(v => v.slice(1, 4))).toEqual((packed?[poolInputs.packPoolInputPair(1n,2n)]:[1n,2n]).map(value => [value, f.candidate.core, abi.getFunction('managePoolPosition')!.selector]));
    await p.assertBeforeSend(); f.setState(f.managed);
    expect(await p.readResult(f.withdrawalHash)).toMatchObject({ status: 'remaining-proof-required', payouts: [100n, 50n], privateAccountingVerified: false });
    const paid = (await f.cap.prepareSnapshot({ positionId: 43n, confirm: async () => true }))!;
    expect(paid.replacementFrom).toBe(f.withdrawalHash);
    f.setState(f.snapshot);
    expect(await paid.readResult(f.snapshotHash)).toMatchObject({ privateAccountingVerified: true, snapshot: { amounts: { shares: 100n, totalShares: 300n } } });
    await expect(f.cap.prepareSnapshot({ positionId: 43n, confirm: async () => true })).resolves.toMatchObject({ action: 'snapshot', closed: false, replacementFrom: f.snapshotHash });
  });
  it.each(['cancel', 'fraction', 'context', 'producer', 'review-state', 'review-wallet', 'revoked'] as const)('rejects %s preview preparation', async fault => {
    const f = await exitFixture();
    const request = { ...f.request, fraction: [...f.request.fraction] as [bigint, bigint], confirm: async () => {
      if (fault === 'review-state') f.before.core[9] = word(55); if (fault === 'review-wallet') f.wallets[3].allowance++;
      return fault !== 'cancel';
    } };
    if (fault === 'fraction') request.fraction = [1n, 1n]; if (fault === 'context') request.expectedContext = word(55);
    if (fault === 'producer') f.reader.issue.mockRejectedValue(new Error('Invalid producer')); if (fault === 'revoked') f.revoke();
    if (fault === 'cancel') expect(await f.cap.prepareExitPreview(request)).toBeNull(); else await expect(f.cap.prepareExitPreview(request)).rejects.toThrow();
    expect(mocks.small).not.toHaveBeenCalled();
  });
  it.each(['call', 'event-context', 'event-values', 'duplicate', 'state', 'wallet', 'receipt', 'lease'] as const)('rejects %s preview proof and grants no withdrawal', async fault => {
    const f = await exitFixture(), p = await f.preparePreview(), proof = f.proofs.get(f.previewHash)!;
    if (fault === 'call') proof.data = '0x12345678';
    if (fault === 'duplicate') proof.logs.push(proof.logs[0]);
    if (fault === 'event-context' || fault === 'event-values') {
      const e = previewAbi.parseLog(proof.logs[0])!;
      proof.logs[0] = { address: f.candidate.core, ...previewAbi.encodeEventLog(e.fragment, [43n,
        fault === 'event-context' ? word(999) : e.args.context,
        [100n, 50n, fault === 'event-values' ? 99n : 100n, 100n, 1n, 2n].map(v => [1n, v])]) };
    }
    if (fault === 'state') f.before.c1[f.pair.marketId][1] = word(999); if (fault === 'wallet') f.wallets[2].balance++;
    if (fault === 'receipt') f.reader.canonical.mockResolvedValueOnce(structuredClone(proof)).mockResolvedValueOnce(null);
    if (fault === 'lease') f.revoke();
    await expect(p.readResult(f.previewHash)).rejects.toThrow();
    await expect(f.cap.prepareAction(f.request)).rejects.toThrow('authenticated exit preview');
  });
  it.each(['fraction', 'minimum', 'receipt', 'reserve', 'wallet'] as const)('rejects %s withdrawal before input encryption', async fault => {
    const f = await exitFixture(), preview = await f.preparePreview(); await preview.readResult(f.previewHash); mocks.wide.mockClear();
    const request = { ...f.request, fraction: [...f.request.fraction] as [bigint, bigint], minimums: [...f.request.minimums] as [bigint, bigint] };
    if (fault === 'fraction') request.fraction = [1n, 3n]; if (fault === 'minimum') request.minimums = [101n, 50n];
    if (fault === 'receipt') f.proofs.get(f.previewHash)!.data = '0x12345678';
    if (fault === 'reserve') f.before.anchors[6][8] = word(999); if (fault === 'wallet') f.wallets[3].balance++;
    await expect(f.cap.prepareAction(request)).rejects.toThrow(); expect(mocks.wide).not.toHaveBeenCalled();
  });
  it.each(['payout', 'duplicate', 'wallet', 'other-market', 'call', 'preview-reorg', 'order', 'nonce-state'] as const)('rejects %s withdrawal result', async fault => {
    const f = await exitFixture(), { p } = await f.prepareWithdrawal(), proof = f.proofs.get(f.withdrawalHash)!; f.setState(f.managed);
    if (fault === 'payout') proof.logs[0] = { address: f.pair.tokens[0], ...transfer.encodeEventLog(transfer.getEvent('Transfer')!, [f.candidate.core, owner, [999n, 0n], [1n, 101n]]) };
    if (fault === 'duplicate') proof.logs.push(proof.logs[0]); if (fault === 'wallet') f.paidWallets[3].balance++;
    if (fault === 'other-market') f.managed.markets[f.candidate.pairs[1].marketId][11] = word(999);
    if (fault === 'call') proof.data = '0x12345678'; if (fault === 'preview-reorg') f.proofs.get(f.previewHash)!.data = '0x12345678';
    if (fault === 'order') { proof.block = f.before.block; f.provider.getTransactionReceipt.mockImplementation(async hash => ({ hash, blockHash: f.before.block.hash, index: 0 })); }
    if (fault === 'nonce-state') f.managed.core[12] = word(99);
    await expect(p.readResult(f.withdrawalHash)).rejects.toThrow();
  });
  it.each(['shares', 'total', 'protected', 'wallet', 'withdrawal-reorg'] as const)('rejects %s remaining snapshot proof', async fault => {
    const f = await exitFixture(), { p } = await f.prepareWithdrawal(); f.setState(f.managed); await p.readResult(f.withdrawalHash);
    const paid = (await f.cap.prepareSnapshot({ positionId: 43n, confirm: async () => true }))!; f.setState(f.snapshot);
    if (fault === 'shares' || fault === 'total') { const original = f.reader.issue.getMockImplementation()!;
      f.reader.issue.mockImplementationOnce(async (...args) => { const value = await original(...args); value.amounts[fault === 'shares' ? 'shares' : 'totalShares']++; return value; }); }
    if (fault === 'protected') f.snapshot.core[9] = word(99); if (fault === 'wallet') f.paidWallets[2].allowance++;
    if (fault === 'withdrawal-reorg') f.proofs.get(f.withdrawalHash)!.data = '0x12345678';
    await expect(paid.readResult(f.snapshotHash)).rejects.toThrow();
  });
});

// Isolated capability tests: the real snapshot-only checker runs here. Reader
// authentication/storage/crypto use the 35 unmocked reader tests separately.
describe.each(['cheap-history'] as const)('%s position capability with isolated authenticated reader', candidateKey => {
  const preparedFixture = async () => {
    const candidate = resolvePreparedDexScope(candidateKey).candidate, pair = candidate.pairs[4];
    const claim = Array.from({ length: 64 }, () => toBeHex(0n, 32)); claim[0] = toBeHex(1n, 32);
    const stored = { positionId: 8n, marketId: pair.marketId, block: { number: 10n, hash }, claim,
      claims: { '8': { marketId: pair.marketId, words: claim } }, protected: ['unchanged'] };
    const wallets = candidate.tokens.map(([token]) => ({ token, balance: 1000n, allowance: 0n }));
    const producer = { kind: 'snapshot', transactionHash:txHash, positionId: 8n, marketId: pair.marketId, block: { number: 10n, hash }, status: 1n,
      context, revisions: [1n, 1n, 1n, 1n], amounts: { amount0: 200n, amount1: 100n, shares: 200n, classId: 1n } };
    let data = abi.encodeFunctionData('poolSnapshot', [8n]);
    const reader = { selectedState: vi.fn(async () => structuredClone(stored)), wallets: vi.fn(async () => structuredClone(wallets)),
      issue: vi.fn(async (_id, kind) => ({ ...producer, kind })), readSnapshot:vi.fn(async()=>producer), current: vi.fn(async value => value),
      canonical: vi.fn(async () => ({ data, block: producer.block, logs: [] })) };
    mocks.reader.mockReturnValue(reader);
    const f = await fixture(candidateKey);
    return { ...f, candidate, reader, producer, stored, wallets, pair, setData: (value: string) => { data = value; } };
  };
  it('requires an authenticated producer and uses mapped canonical pair metadata', async () => {
    const f = await preparedFixture();
    await expect(f.cap.readPosition(8n)).resolves.toMatchObject({amounts:null,readyToSign:false});
    const result = await f.cap.readPosition(8n, { producerHash: txHash });
    expect(result).toMatchObject({ marketId: f.pair.marketId, poolTokens: f.pair.tokens, producerKind: 'snapshot', amounts: f.producer.amounts });
    expect(mocks.reader).toHaveBeenCalledWith(expect.objectContaining({ marketId: f.pair.marketId }));
    expect(f.provider.send).toHaveBeenCalledWith('eth_getStorageAt', [resolvePreparedDexScope(candidateKey).candidate.core,
      keccak256(AbiCoder.defaultAbiCoder().encode(['uint256', 'uint256'], [8n, 18n])), { blockHash: hash, requireCanonical: true }]);
    expect(f.reader.issue).toHaveBeenCalledWith(8n, 'snapshot', txHash, undefined);
    expect(f.provider.send.mock.calls.some(([method, args]) => method === 'eth_call' &&
      args[0].data === abi.encodeFunctionData('poolSnapshot', [8n]))).toBe(false);
    expect(mocks.decrypt).not.toHaveBeenCalled();
  });
  it('finds the current snapshot without a hash and does not scan its checked block twice',async()=>{
    const f=await preparedFixture();
    const event=new Interface(['event PoolSnapshotRefreshed(uint256 indexed positionId,bytes32 context,(uint256 ciphertextHigh,uint256 ciphertextLow)[10] userValues)']);
    const log=event.encodeEventLog(event.getEvent('PoolSnapshotRefreshed')!,[8n,context,Array.from({length:10},()=>[1n,2n])]);
    f.provider.getLogs.mockResolvedValue([{...log,address:f.candidate.core,transactionHash:txHash,blockNumber:10,index:0,removed:false}]);
    await expect(f.cap.readPosition(8n)).resolves.toMatchObject({amounts:f.producer.amounts,producerHash:txHash,readyToSign:false});
    expect(f.reader.readSnapshot).toHaveBeenCalledWith(8n,txHash);
    expect(f.reader.issue).not.toHaveBeenCalled();expect(f.reader.current).not.toHaveBeenCalled();
    expect(mocks.small).not.toHaveBeenCalled();expect(mocks.wide).not.toHaveBeenCalled();
  });
  it.each(['stale-context','removed','wrong-id','unverified'] as const)('does not reveal an automatic %s snapshot',async fault=>{
    const f=await preparedFixture(),event=new Interface(['event PoolSnapshotRefreshed(uint256 indexed positionId,bytes32 context,(uint256 ciphertextHigh,uint256 ciphertextLow)[10] userValues)']);
    const log=event.encodeEventLog(event.getEvent('PoolSnapshotRefreshed')!,[fault==='wrong-id'?9n:8n,fault==='stale-context'?toBeHex(99n,32):context,Array.from({length:10},()=>[1n,2n])]);
    f.provider.getLogs.mockResolvedValue([{...log,address:f.candidate.core,transactionHash:txHash,blockNumber:10,index:0,removed:fault==='removed'}]);
    if(fault==='unverified')f.reader.readSnapshot.mockRejectedValue(new Error('Owner envelope differs'));
    if(fault==='stale-context')await expect(f.cap.readPosition(8n)).resolves.toMatchObject({amounts:null});
    else await expect(f.cap.readPosition(8n)).rejects.toThrow();
    expect(mocks.small).not.toHaveBeenCalled();expect(mocks.wide).not.toHaveBeenCalled();
  });
  it('passes an arbitrary fund call to the exact authenticated reader without granting spending authority', async () => {
    const f = await preparedFixture(); f.setData('0x12345678');
    await expect(f.cap.readPosition(8n, { producerHash: txHash })).resolves.toMatchObject({ producerKind: 'fund', readyToSign: false });
    expect(f.reader.issue).toHaveBeenCalledWith(8n, 'fund', txHash, '0x12345678');
    await expect(f.cap.prepareAction(f.request)).rejects.toThrow('authenticated exit preview');
    expect(mocks.wide).not.toHaveBeenCalled();
  });
  it.each(['market', 'producer', 'public-context', 'revoked'] as const)('rejects %s read mismatch', async fault => {
    const f = await preparedFixture();
    if (fault === 'market') f.provider.send.mockImplementationOnce(async () => ({ number: '0xa', hash })).mockImplementationOnce(async () => toBeHex(0n, 32));
    if (fault === 'producer') f.reader.issue.mockRejectedValueOnce(new Error('Invalid canonical producer'));
    if (fault === 'public-context') f.state.context = toBeHex(51n, 32);
    if (fault === 'revoked') f.revoke();
    await expect(f.cap.readPosition(8n, { producerHash: txHash })).rejects.toThrow();
  });
  it('prepares a branded snapshot and accepts only the real snapshot-only field transition', async () => {
    const f = await preparedFixture(), prepared = (await f.cap.prepareSnapshot({ positionId: 8n, confirm: async () => true }))!;
    assertCurrentPoolPositionPrepared(prepared, f.signer);
    expect(prepared).toMatchObject({ marketId: f.pair.marketId, poolTokens: f.pair.tokens, data: abi.encodeFunctionData('poolSnapshot', [8n]), readyToSign: false });
    await expect(prepared.assertBeforeSend()).resolves.toBeUndefined();
    if('sealBeforeSend' in prepared)prepared.sealBeforeSend();
    f.stored.claim[16] = toBeHex(9n, 32);
    await expect(prepared.readResult(txHash)).resolves.toMatchObject({ action: 'snapshot', status: 'active-snapshot-verified', snapshot: { marketId: f.pair.marketId } });
    expect(f.reader.issue).toHaveBeenCalledWith(8n, 'snapshot', txHash, prepared.data);
    expect(f.reader.canonical.mock.calls.length).toBe(candidateKey==='cheap-history'&&transactionScopedSnapshots?2:3);
    expect(mocks.decrypt).not.toHaveBeenCalled();
  });
  it.each(['state', 'wallet', 'missing-wallet', 'market', 'lease'] as const)('rejects %s drift during snapshot review', async fault => {
    const f = await preparedFixture();
    const preparation=f.cap.prepareSnapshot({ positionId: 8n, confirm: async () => {
      if (fault === 'state') f.stored.protected[0] = 'changed';
      if (fault === 'wallet') f.wallets[3].allowance++;
      if (fault === 'missing-wallet') f.wallets.pop();
      if (fault === 'market') f.provider.send.mockImplementation(async method => method === 'eth_getBlockByNumber' ? { number: '0xa', hash } : toBeHex(0n, 32));
      if (fault === 'lease') f.revoke();
      return true;
    } });
    if(candidateKey==='cheap-history'&&(fault==='state'||fault==='wallet'))await expect(preparation).resolves.toMatchObject({action:'snapshot'});
    else await expect(preparation.then(async prepared=>{await prepared!.assertBeforeSend();})).rejects.toThrow();
    expect(f.reader.issue).not.toHaveBeenCalled();
  });
  it.each(['state', 'wallet', 'missing-wallet', 'receipt', 'old-block', 'producer'] as const)('rejects %s snapshot result corruption', async fault => {
    const f = await preparedFixture(), prepared = (await f.cap.prepareSnapshot({ positionId: 8n, confirm: async () => true }))!;
    if('sealBeforeSend' in prepared)prepared.sealBeforeSend();
    if (fault === 'state') f.stored.protected[0] = 'changed';
    if (fault === 'wallet') f.wallets[2].balance--;
    if (fault === 'missing-wallet') f.wallets.pop();
    if (fault === 'receipt') f.reader.canonical.mockResolvedValueOnce({ data: prepared.data, block: f.producer.block, logs: [] }).mockResolvedValue({ data: prepared.data, block: f.producer.block, logs: ['changed'] } as never);
    if (fault === 'old-block') f.producer.block.number = 9n;
    if (fault === 'producer') f.reader.issue.mockRejectedValueOnce(new Error('Invalid producer'));
    if(candidateKey==='cheap-history'&&transactionScopedSnapshots&&['state','wallet','missing-wallet'].includes(fault))
      await expect(prepared.readResult(txHash)).resolves.toMatchObject({status:'active-snapshot-verified',privateAccountingVerified:false});
    else await expect(prepared.readResult(txHash)).rejects.toThrow();
  });
  it('cancelled snapshot creates no producer and unknown wallet scope is held', async () => {
    const f = await preparedFixture();
    await expect(f.cap.prepareSnapshot({ positionId: 8n, confirm: async () => false })).resolves.toBeNull();
    f.wallets.pop();
    await expect(f.cap.prepareSnapshot({ positionId: 8n, confirm: async () => true })).rejects.toThrow('all four');
    expect(f.reader.issue).not.toHaveBeenCalled();
  });
  it.each([2n, 4n])('retains status%s snapshot metadata', async status => {
    const f = await preparedFixture(); f.state.status = status; f.producer.status = status;
    f.stored.claim[0] = toBeHex(status, 32); if (status === 4n) f.producer.amounts.shares = 0n;
    const prepared = (await f.cap.prepareSnapshot({ positionId: 8n, confirm: async review => {
      expect(review.closed).toBe(status === 4n); return true;
    } }))!;
    f.stored.claim[16] = toBeHex(9n, 32);
    await expect(prepared.readResult(txHash)).resolves.toMatchObject({ snapshot: { status },
      status: status === 4n ? 'closed-snapshot-verified' : 'active-snapshot-verified', privateAccountingVerified: false });
  });
  it('rejects closed system ciphertext changes through the real checker', async () => {
    const f = await preparedFixture(); f.state.status = 4n; f.producer.status = 4n; f.stored.claim[0] = toBeHex(4n, 32);
    const prepared = (await f.cap.prepareSnapshot({ positionId: 8n, confirm: async () => true }))!;
    f.stored.claim[14] = toBeHex(1n, 32);
    await expect(prepared.readResult(txHash)).rejects.toThrow('financial state');
  });
  it('rechecks the canonical receipt after final public position reads', async () => {
    const f = await preparedFixture(), prepared = (await f.cap.prepareSnapshot({ positionId: 8n, confirm: async () => true }))!;
    if('sealBeforeSend' in prepared)prepared.sealBeforeSend();
    const proof = { data: prepared.data, block: f.producer.block, logs: [] };
    f.reader.canonical.mockResolvedValueOnce(proof);
    if(!(candidateKey==='cheap-history'&&transactionScopedSnapshots))f.reader.canonical.mockResolvedValueOnce(proof);
    f.reader.canonical.mockResolvedValue(null as never);
    await expect(prepared.readResult(txHash)).rejects.toThrow('after position reads');
  });
  it('does not replace an authenticated producer when its current-state check fails', async () => {
    const f = await preparedFixture();
    f.reader.current.mockRejectedValueOnce(new Error('Stale producer'));
    await expect(f.cap.readPosition(8n, { producerHash: txHash })).rejects.toThrow('Stale producer');
    await expect(f.cap.readPosition(8n)).resolves.toMatchObject({amounts:null});
  });
});
