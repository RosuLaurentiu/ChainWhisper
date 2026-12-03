import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { AbiCoder, Interface, getAddress, keccak256, toBeHex } from '@coti-io/coti-ethers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertCurrentPoolFundingNativeAdmission, createCurrentPoolSubmissionAdapter } from './currentDexPoolSubmission';
import { CW233_BUILD_2_GRAPH, STAGED_SHARED_HISTORY_DEX_CANDIDATE as candidate, resolveCurrentCheapDexCandidate, type CurrentCheapDexCandidateKey } from './dexV2Deployment';
import { CURRENT_POOL_FUNDING_ABI, PREPARED_POOL_FUNDING_ABI, encodeCurrentPoolCreation, encodeCurrentPoolFundingPreview, encodePreparedPoolCreation, encodePreparedPoolFundingPreview, encodePreparedPoolTopUp } from './currentDexPoolFunding';
import * as poolInputs from './currentDexPoolFunding';
import { resolvePreparedDexScope } from './currentDexPreparedScope';
import { CurrentPoolProofMismatch } from './currentDexPoolProofError';
import { CURRENT_DEX_PENDING_ATTEMPT_KEY } from './currentDexPendingAttempt';
import * as currentDexC1SwapPolicy from './currentDexC1SwapPolicy';

import { wasCurrentDexUnsentReleased } from './currentDexSendBoundary';
import { currentDexNormalUseReloadKey } from './currentDexNativeReload';

// CW-086: only a registered signer has the browser wallet context. Every other signer keeps the engineering path.
const browserContexts = vi.hoisted(() => new WeakMap<object, { owner: string }>());
vi.mock('../features/wallet/ownerCotiMetaMaskCapability', () => ({
  hasCurrentDexBrowserSigner: (signer: object | undefined, owner: string) =>
    !!signer && browserContexts.get(signer)?.owner === owner.toLowerCase()
}));
// Adapter unit tests mock only the issuer brand. Genuine owner issuance is tested separately.
const brands = vi.hoisted(() => new WeakMap<object, object>());
vi.mock('../features/wallet/currentDexPoolFundingCapability', () => ({
  assertCurrentPoolFundingPrepared: (prepared: object, signer: object) => {
    if (brands.get(prepared) !== signer) throw new Error('Wrong owner wallet session');
  }
}));
const owner = `0x${'22'.repeat(20)}`, blockHash = toBeHex(31n, 32), txHash = toBeHex(32n, 32), context = toBeHex(33n, 32);
const chainId = BigInt(candidate.chainId), abi = new Interface(CURRENT_POOL_FUNDING_ABI);
const signature = `0x${'11'.repeat(65)}`;
const inputs = Array.from({ length: 13 }, (_, i) => ({
  ciphertext: i === 1 || i === 2 ? { ciphertextHigh: 1n, ciphertextLow: BigInt(i) } : BigInt(i), signature
}));
const previewData = encodeCurrentPoolFundingPreview(0n, inputs);
const fundingData = encodeCurrentPoolCreation(previewData, context, inputs);
const localTechnicalSuccessGraphs = new Set<string>();
const assertRealD06AppAuthority = currentDexC1SwapPolicy.assertCurrentD06AppAuthority;
const assertRealPoolAppAuthority = currentDexC1SwapPolicy.assertCurrentAppPoolAuthority;
const fixture = (selectedOwner = owner) => {
  const owner = selectedOwner;
  const values = new Map<string, string>();
  vi.stubGlobal('window', { sessionStorage: { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } } });
  const signer = {}, lease = { active: true };
  const guard = vi.fn(async () => { if (!lease.active) throw new Error('Session revoked'); });
  const preview = { transactionHash: txHash, context, amounts: { used0: 100n, used1: 50n } };
  const funded = { transactionHash: txHash, positionId: 8n, used0: 100n, used1: 50n };
  const base = { chainId, from: owner, to: candidate.core as string, value: 0n as const, graph: candidate.graph as string,
    packageSha256: candidate.packageSha256 as string, readyToSign: false as const, assertCurrent: guard,
    intent: { principal: owner, core: candidate.core as string, chainId } };
  const prepared = { ...base, data: previewData, readPreview: vi.fn(async () => preview) };
  const funding = { ...base, data: fundingData, amounts: preview.amounts, previewTransactionHash: toBeHex(40n, 32),
    previewContext: context, readFunding: vi.fn(async () => funded) };
  brands.set(prepared, signer); brands.set(funding, signer);
  let sent: null | { chainId: bigint; from: string; to: string; value: bigint; data: string; gasLimit: bigint;
    nonce: number; hash: string; blockNumber: number; blockHash: string } = null;
  const log = { address: candidate.core, ...abi.encodeEventLog(abi.getEvent('PoolFundingPreviewed')!, [0n, context,
    Array.from({ length: 10 }, (_, i) => [BigInt(i), BigInt(i + 1)])]) };
  const receipt = { hash: txHash, status: 1, from: owner, to: candidate.core as string, blockNumber: 30, blockHash,
    logs: [log] as Array<{ address: string; topics: string[]; data: string }> };
  const transport = { verifyCanonicalInclusion: vi.fn(async () => {}), assertCurrent: guard, estimateGas: vi.fn(async () => 1n),
    readHead: vi.fn(async () => ({ number: 30n, hash: blockHash, timestamp: 100n, gasLimit: 120_000_000n })),
    readNonce: vi.fn(async () => 4), readBlockHash: vi.fn(async () => blockHash),
    readNativeResources: vi.fn(async (head: { number: bigint; hash: string; timestamp: bigint; gasLimit: bigint }) => ({
      owner, chainId, head, latestNonce: 4, pendingNonce: 4, baseFeePerGas: 1n, gasPrice: 50_000_000n,
      balance: 10n ** 18n, code: '0x'
    })),
    send: vi.fn(async request => { sent = { ...request, hash: txHash, blockNumber: 30, blockHash }; return { ...request, hash: txHash }; }),
    readTransaction: vi.fn(async () => sent), waitForReceipt: vi.fn(async () => receipt) };
  const attest = vi.fn(async () => {}), requireFunding = vi.fn(async () => {});
  const make = (currentSigner = signer, candidateKey: CurrentCheapDexCandidateKey = 'cheap-history', clock = 100n) => createCurrentPoolSubmissionAdapter({ signer: currentSigner, ownerAddress: owner,
    candidate: candidateKey, chainId, transport, attest, requireFunding, now: () => clock });
  return { prepared, funding, preview, funded, transport, attest, requireFunding, values, make, lease, receipt,
    transaction: () => sent!, brand: (value: object) => { brands.set(value, signer); } };
};
beforeEach(() => {
  vi.spyOn(currentDexC1SwapPolicy, 'assertCurrentD06AppAuthority').mockImplementation(graph => {
    if (!localTechnicalSuccessGraphs.has(graph)) assertRealD06AppAuthority(graph);
  });
  vi.spyOn(currentDexC1SwapPolicy, 'assertCurrentAppPoolAuthority').mockImplementation((graph, scope) => {
    if (!localTechnicalSuccessGraphs.has(graph)) assertRealPoolAppAuthority(graph, scope);
  });
});

afterEach(() => { localTechnicalSuccessGraphs.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('shared-history Pool funding phase admission', () => {
  it('admits the exact registered creation path', () => {
    expect(() => assertCurrentPoolFundingNativeAdmission(resolveCurrentCheapDexCandidate('cheap-history'))).not.toThrow();
  });
  it('admits the exact registered same-position top-up path', () => {
    expect(() => assertCurrentPoolFundingNativeAdmission(resolveCurrentCheapDexCandidate('cheap-history'), 'top-up')).not.toThrow();
  });
  it.each(['creation', 'top-up'] as const)('rejects changed metadata for %s', mode => {
    for (const field of ['core', 'packageSha256', 'chainId', 'genesisHash'] as const) {
      const changed = { ...resolveCurrentCheapDexCandidate('cheap-history'), [field]: field==='chainId'?1:'changed' };
      expect(() => assertCurrentPoolFundingNativeAdmission(changed as never, mode)).toThrow();
    }
  });
  it('rejects an unknown funding phase', () => {
    expect(() => assertCurrentPoolFundingNativeAdmission(resolveCurrentCheapDexCandidate('cheap-history'), 'other' as never)).toThrow();
  });
});

describe.each(['cheap-history'] as const)('%s local technical-path Pool submission', candidateKey => {
  const artifact = readFileSync(new URL('../../../ChainWhisper Contracts V2/validation/candidates/shared-core-exit-preview-2026-10-07/build-1/snapshot/contracts/dex/ChainWhisperDexCore.sol/ChainWhisperDexCore.json', import.meta.url));
  expect(createHash('sha256').update(artifact).digest('hex')).toBe('bc9b2d77819308369365fe87acbeb1e092ad55184be51402eaa698f9de5d7ad0');
  const frozenCore = new Interface(JSON.parse(artifact.toString('utf8')).abi);
  function preparedFixture(index = 0, allow = false, selectedOwner = owner) {
    const f = fixture(selectedOwner), c = resolvePreparedDexScope(candidateKey).candidate, pair = c.pairs[index];
    const data = encodePreparedPoolFundingPreview(pair.marketId, 0n, inputs);
    const intent = { principal: selectedOwner, core: c.core as string, chainId, marketId: pair.marketId as string, poolTokens: pair.tokens as readonly string[],
      classId: 0n, budgets: [1_000_000n,1_000_000n] as const, terms: [1n,1n,1n,1n,1n,1n,1n,1n,1n,200n] as const };
    Object.assign(f.prepared, { to: c.core, graph: c.graph, packageSha256: c.packageSha256, data, intent });
    const funding = Object.assign(f.funding, { to: c.core, graph: c.graph, packageSha256: c.packageSha256, intent,
      data: encodePreparedPoolCreation(pair.marketId, data, context, inputs), assertBeforeFunding: vi.fn(async () => {}) });
    f.receipt.to = c.core; f.receipt.logs[0].address = c.core;
    if (allow) {
      localTechnicalSuccessGraphs.add(c.graph);
    }
    return { ...f, funding, c, pair, adapter: f.make(undefined, candidateKey) };
  }
  function topUpFixture(index = 0, allow = false, packedOverride?: boolean) {
    const f = preparedFixture(index, allow), id = 43n, ownerContext = toBeHex(77n, 32);
    const packed = packedOverride ?? poolInputs.usesPackedPoolInputs(f.c);
    const topInputs = [{ ciphertext: { ciphertextHigh: 1n, ciphertextLow: 10n }, signature },
      { ciphertext: { ciphertextHigh: 1n, ciphertextLow: 20n }, signature }, ...(packed ?
        [{ ciphertext: { ciphertextHigh: 1n, ciphertextLow: 200n }, signature }] : [{ ciphertext: 1n, signature }, { ciphertext: 200n, signature }])];
    const data = encodePreparedPoolFundingPreview(f.pair.marketId, id, topInputs, packed);
    const prepared = Object.assign(f.prepared, { positionId: id, ownerContext, data });
    const funding = Object.assign(f.funding, { positionId: id, ownerContext, previewData: data,
      data: encodePreparedPoolTopUp(f.pair.marketId, id, data, context, ownerContext, topInputs, packed) });
    f.receipt.logs = [{ address: f.c.core, ...abi.encodeEventLog(abi.getEvent('PoolFundingPreviewed')!, [id, context,
      Array.from({ length: 10 }, (_, i) => [BigInt(i), BigInt(i + 1)])]) }];
    return { ...f, prepared, funding, id, ownerContext, topInputs, packed };
  }
  it.runIf(candidate.graph === CW233_BUILD_2_GRAPH).each(['preview', 'fund'] as const)(
    'admits selected CW-233 browser Pool creation at %s', async phase => {
      const f = preparedFixture(), signer = brands.get(f.prepared)!;
      browserContexts.set(signer, { owner });
      f.values.set(currentDexNormalUseReloadKey({ owner, graph: f.c.graph, chainId }), JSON.stringify({
        budget: { version: 2, owner, candidateGraph: f.c.graph, start: '1', committedWei: '0', activeSwap: null, charges: [] },
        authentication: blockHash
      }));
      Object.assign(f.transport, { admitOwnerRecord: vi.fn(async () => {}) });
      vi.mocked(currentDexC1SwapPolicy.assertCurrentAppPoolAuthority).mockImplementation(assertRealPoolAppAuthority);
      const packedInputs = [{ ciphertext: 1n, signature }, ...Array.from({ length: 7 }, (_, index) => ({
        ciphertext: { ciphertextHigh: 1n, ciphertextLow: BigInt(index + 2) }, signature
      }))];
      const data = encodePreparedPoolFundingPreview(f.pair.marketId, 0n, packedInputs, true);
      f.prepared.data = data;
      f.funding.data = encodePreparedPoolCreation(f.pair.marketId, data, context, packedInputs, true);
      const submit = () => phase === 'preview' ? f.adapter.submitPoolPreview(f.prepared as never)
        : f.adapter.submitPoolFunding(f.funding as never);
      browserContexts.set(signer, { owner: f.c.core });
      await expect(submit()).rejects.toThrow('connected App-wallet hold remains active');
      expect(f.transport.send).not.toHaveBeenCalled();
      browserContexts.set(signer, { owner });
      await expect(submit()).resolves.toMatchObject({ transactionHash: txHash });
      expect(f.transport.send).toHaveBeenCalledTimes(1);
    });

  it.runIf(candidate.graph === CW233_BUILD_2_GRAPH)('admits only connected new-Pool approval and cleanup on CW-233', () => {
    const signer = {};
    browserContexts.set(signer, { owner });
    const scope = { owner, budgets: [120n, 70n] as const, tolerance: [0n, 1n] as const, classId: 1n };
    for (const action of ['approve-create', 'clear-create'] as const) {
      expect(() => assertRealPoolAppAuthority(candidate.graph, { ...scope, action }, signer)).not.toThrow();
    }
    expect(() => assertRealPoolAppAuthority(candidate.graph, { ...scope, action: 'approve-top-up', positionId: 10n }, signer)).toThrow('hold');
    expect(() => assertRealPoolAppAuthority(candidate.graph, { ...scope, action: 'create', budgets: [0n, 70n] }, signer)).toThrow('terms are outside');
    expect(() => assertRealPoolAppAuthority(candidate.graph, { ...scope, action: 'create', tolerance: [2n, 100n] }, signer)).toThrow('terms are outside');
    expect(() => assertRealPoolAppAuthority(candidate.graph, { ...scope, action: 'create', positionId: 10n }, signer)).toThrow('terms are outside');
    expect(() => currentDexC1SwapPolicy.assertCurrentAppPoolAllowanceCleanupAuthority(candidate.graph, owner, signer)).not.toThrow();
    expect(() => currentDexC1SwapPolicy.assertCurrentAppPoolAllowanceCleanupAuthority(candidate.graph, owner)).toThrow('hold');
  });
  // CW-086, decision-033: the normal browser App releases a Pool request that the wallet rejected and never sent.
  describe('release of a wallet-rejected Pool request in the browser App', () => {
    const browser = (topUp = false) => {
      if (topUp) vi.spyOn(poolInputs, 'usesPackedPoolInputs').mockReturnValue(true);
      const f = topUp ? topUpFixture(0, true, true) : preparedFixture(0, true), signer = brands.get(f.prepared)!;
      browserContexts.set(signer, { owner });
      f.values.set(currentDexNormalUseReloadKey({ owner, graph: f.c.graph, chainId }), JSON.stringify({
        budget: { version: 2, owner, candidateGraph: f.c.graph, start: '1', committedWei: '0', activeSwap: null, charges: [] }, authentication: blockHash }));
      Object.assign(f.transport, { admitOwnerRecord: vi.fn(async () => {}) });
      return f;
    };
    const rejection = () => Object.assign(new Error('User rejected the request.'), { code: 4001 });
    const saved = (f: ReturnType<typeof browser>) => JSON.parse(f.values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY)!);
    it.each(['current', 'stale at admission', 'stale before send', 'estimate fails'] as const)(
      'checks the browser top-up preview at admission and before send: %s', async state => {
        const f = browser(true);
        const proofs = vi.fn(async () => {});
        if (state === 'stale at admission') proofs.mockRejectedValueOnce(new Error('Pool proof changed'));
        if (state === 'stale before send') proofs.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Pool proof changed'));
        Object.assign(f.prepared, { assertCurrent: proofs });
        if (state === 'estimate fails') f.transport.estimateGas.mockResolvedValueOnce(1n).mockResolvedValueOnce(0n);
        const result = f.adapter.submitPoolTopUpPreview(f.prepared as never);
        if (state === 'current') {
          await expect(result).resolves.toMatchObject({ transactionHash: txHash });
          expect(f.transport.send).toHaveBeenCalledOnce();
        } else {
          await expect(result).rejects.toThrow(state === 'estimate fails' ? 'strict estimate' : 'Pool proof changed');
          expect(f.transport.send).not.toHaveBeenCalled();
          expect(f.values.has(CURRENT_DEX_PENDING_ATTEMPT_KEY)).toBe(false);
        }
        expect(proofs).toHaveBeenCalledTimes(state === 'current' || state === 'stale before send' ? 2 : 1);
        if (state === 'current' || state === 'stale before send')
          expect(proofs.mock.invocationCallOrder[1]).toBeGreaterThan(f.transport.estimateGas.mock.invocationCallOrder[1]);
      });
    it.each(['pool-preview', 'pool-fund'] as const)('releases a rejected %s request and permits the same request again', async phase => {
      const f = browser(), error = rejection();
      const submit = () => phase === 'pool-preview' ? f.adapter.submitPoolPreview(f.prepared as never) : f.adapter.submitPoolFunding(f.funding as never);
      f.transport.send.mockRejectedValueOnce(error);
      await expect(submit()).rejects.toBe(error);
      expect(wasCurrentDexUnsentReleased(error)).toBe(true);
      expect(f.values.has(CURRENT_DEX_PENDING_ATTEMPT_KEY)).toBe(false);
      await submit();
      expect(saved(f)).toMatchObject({ phase, txHash });
      expect(f.transport.send).toHaveBeenCalledTimes(2);
    });
    it('keeps a rejected preview locked while its nonce is pending, then releases it in recovery and permits it again', async () => {
      const f = browser(), error = rejection(); let pendingNonce = 4;
      f.transport.readNativeResources.mockImplementation(async head => ({ owner, chainId, head, latestNonce: 4, pendingNonce,
        baseFeePerGas: 1n, gasPrice: 50_000_000n, balance: 10n ** 18n, code: '0x' }));
      f.transport.send.mockImplementationOnce(async () => { pendingNonce = 5; throw error; });
      await expect(f.adapter.submitPoolPreview(f.prepared as never)).rejects.toBe(error);
      expect(wasCurrentDexUnsentReleased(error)).toBe(false);
      expect(saved(f)).toMatchObject({ phase: 'pool-preview', txHash: null, walletRejected: true });
      await expect(f.adapter.recoverPendingPoolAttempt()).rejects.toThrow('The reserved wallet nonce is used or pending');
      expect(f.values.has(CURRENT_DEX_PENDING_ATTEMPT_KEY)).toBe(true); pendingNonce = 4;
      await expect(f.adapter.recoverPendingPoolAttempt()).resolves.toMatchObject({ status: 'released-unsent', readyToSign: false });
      expect(f.values.has(CURRENT_DEX_PENDING_ATTEMPT_KEY)).toBe(false);
      await f.adapter.submitPoolPreview(f.prepared as never);
      expect(saved(f)).toMatchObject({ phase: 'pool-preview', txHash });
      expect(f.transport.send).toHaveBeenCalledTimes(2);
    });
    it('keeps an unknown wallet result locked', async () => {
      const f = browser(); f.transport.send.mockRejectedValueOnce(new Error('TEST_UNKNOWN_POOL_SEND'));
      await expect(f.adapter.submitPoolPreview(f.prepared as never)).rejects.toThrow('TEST_UNKNOWN_POOL_SEND');
      expect(saved(f)).toMatchObject({ phase: 'pool-preview', txHash: null });
      expect(saved(f).walletRejected).toBeUndefined();
      expect(f.transport.send).toHaveBeenCalledOnce();
    });
    it('keeps a rejected top-up funding locked, because a top-up handoff is not released', async () => {
      const f = browser(true), error = rejection();
      f.transport.send.mockRejectedValueOnce(error);
      await expect(f.adapter.submitPoolTopUpFunding(f.funding as never)).rejects.toBe(error);
      expect(wasCurrentDexUnsentReleased(error)).toBe(false);
      expect(saved(f)).toMatchObject({ phase: 'pool-fund', txHash: null, poolTopUpHash: null });
      expect(saved(f).walletRejected).toBeUndefined();
      expect(f.transport.send).toHaveBeenCalledOnce();
    });
  });
  it('retains packed top-up pending recovery without a resend with isolated candidate selection', async () => {
    const profile = vi.spyOn(poolInputs, 'usesPackedPoolInputs').mockReturnValue(true);
    try {
      const f = topUpFixture(0, true, true);
      await f.adapter.submitPoolTopUpFunding(f.funding as never);
      await expect(f.adapter.recoverPendingPoolAttempt()).resolves.toMatchObject({ action: 'top-up',
        status: 'observed-mined-verification-held', privateAccountingVerified: false, readyToSign: false });
      expect(f.transport.send).toHaveBeenCalledTimes(1);
    } finally { profile.mockRestore(); }
  });
  it.each(['preview', 'fund'] as const)('holds real top-up %s before nonce, estimate or send', async phase => {
    const f = topUpFixture();
    await expect(phase === 'preview' ? f.adapter.submitPoolTopUpPreview(f.prepared as never) : f.adapter.submitPoolTopUpFunding(f.funding as never))
      .rejects.toThrow('App signing hold remains active');
    for (const mock of [f.transport.readNonce, f.transport.estimateGas, f.transport.send]) expect(mock).not.toHaveBeenCalled();
    expect(f.values.size).toBe(0);
  });
  it('keeps the real shared-history App hold before nonce, estimate or send', async () => {
    const f = preparedFixture();
    await expect(f.adapter.submitPoolPreview(f.prepared as never)).rejects.toThrow('Shared-history DEX App signing hold remains active');
    expect(f.transport.readNonce).not.toHaveBeenCalled(); expect(f.transport.estimateGas).not.toHaveBeenCalled();
    expect(f.transport.send).not.toHaveBeenCalled(); expect(f.values.size).toBe(0);
  });
  it('reaches the real engineering Pool send with exact issuer terms', async () => {
    const f = preparedFixture(0, false, '0x8b749251cf1f712d4e39fd048c53394af03e10be');
    const sent = await f.adapter.submitPoolPreview(f.prepared as never);
    expect(sent.transactionHash).toBe(txHash);
    expect(f.transport.send).toHaveBeenCalledWith(expect.objectContaining({ from: getAddress(f.prepared.from), to: getAddress(f.c.core), data: f.prepared.data, gasLimit:100_000_000n }),expect.any(Function));
    expect(f.transport.estimateGas).toHaveBeenCalled();
  });
  it.each([0, 1, 2, 3, 4, 5])('retains exact top-up call and pre-funding proof for pair%i', async index => {
    const f = topUpFixture(index, true), sent = await f.adapter.submitPoolTopUpFunding(f.funding as never);
    expect(frozenCore.encodeFunctionData('managePoolPosition', frozenCore.decodeFunctionData('managePoolPosition', f.funding.data))).toBe(f.funding.data);
    expect(frozenCore.encodeFunctionData('previewPoolFunding', frozenCore.decodeFunctionData('previewPoolFunding', f.prepared.data))).toBe(f.prepared.data);
    expect(f.transport.estimateGas).toHaveBeenCalledTimes(2);
    expect(f.transport.estimateGas).toHaveBeenCalledWith(expect.objectContaining({ data: f.funding.data, nonce: 4, gasLimit: 100_000_000n }));
    expect(f.funding.assertBeforeFunding).toHaveBeenCalledTimes(3); expect(f.requireFunding).toHaveBeenCalledTimes(3);
    await expect(sent.recover()).resolves.toBe(f.funded);
    expect(f.transport.verifyCanonicalInclusion).toHaveBeenCalledTimes(2);
    expect(JSON.parse(f.values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY)!)).toMatchObject({phase:'pool-fund',poolTopUpHash:null,txHash});
  });
  it.each(['preview', 'fund'] as const)('retains same-session top-up %s recovery without resending', async phase => {
    const f = topUpFixture(3, true);
    if (phase === 'preview') await f.adapter.submitPoolTopUpPreview(f.prepared as never);
    else await f.adapter.submitPoolTopUpFunding(f.funding as never);
    await expect(f.make(undefined, candidateKey).recoverCurrentPreparedPoolFundingResult()).resolves.toBe(phase === 'preview' ? f.preview : f.funded);
    expect(f.transport.send).toHaveBeenCalledOnce();
  });
  it.each(['preview', 'fund'] as const)('reloads top-up %s as metadata only, without creation mint proof', async phase => {
    const f = topUpFixture(2, true);
    if (phase === 'preview') await f.adapter.submitPoolTopUpPreview(f.prepared as never);
    else { await f.adapter.submitPoolTopUpFunding(f.funding as never); f.receipt.logs = []; }
    const saved=f.values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY);
    await expect(f.make({}, candidateKey).recoverPendingPoolAttempt()).resolves.toMatchObject({ status: phase==='fund'?'observed-mined-verification-held':'observed-mined',
      action: 'top-up', positionId: 43n, privateAccountingVerified: false, readyToSign: false });
    if(phase==='fund')expect(f.values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY)).toBe(saved);
    expect(f.prepared.readPreview).not.toHaveBeenCalled(); expect(f.funding.readFunding).not.toHaveBeenCalled(); expect(f.transport.send).toHaveBeenCalledOnce();
  });
  it('preserves a legacy top-up funding journal with no new marker during public recovery',async()=>{
    const f=topUpFixture(2,true);await f.adapter.submitPoolTopUpFunding(f.funding as never);f.receipt.logs=[];
    const old=JSON.parse(f.values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY)!);delete old.poolTopUpHash;
    const saved=JSON.stringify(old);f.values.set(CURRENT_DEX_PENDING_ATTEMPT_KEY,saved);
    expect(await f.make({},candidateKey).recoverPendingPoolAttempt()).toMatchObject({status:'observed-mined-verification-held',poolTopUpHash:txHash,privateAccountingVerified:false,readyToSign:false});
    expect(f.values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY)).toBe(saved);expect(f.funding.readFunding).not.toHaveBeenCalled();expect(f.transport.send).toHaveBeenCalledOnce();
  });
  it.each(['id', 'zero-id', 'owner-context', 'preview-context', 'action', 'inner-suffix', 'outer-suffix', 'ciphertext', 'preview-id', 'creation-method'] as const)('rejects top-up %s mutation before any send', async fault => {
      const f = topUpFixture(0, true), host = new Interface(PREPARED_POOL_FUNDING_ABI), coder = AbiCoder.defaultAbiCoder();
      const args = [...host.decodeFunctionData('managePoolPosition', f.funding.data)];
      if (fault === 'id') args[0] = 44n;
      if (fault === 'zero-id') args[0] = 0n;
      if (fault === 'owner-context') args[1] = blockHash;
      if (fault === 'action') args[2] = 4;
      if (fault === 'inner-suffix') args[3] += '00';
      if (fault === 'preview-context') { const inner = [...coder.decode(['bytes32', 'bytes'], args[3])]; inner[0] = blockHash;
        args[3] = coder.encode(['bytes32', 'bytes'], inner); }
      f.funding.data = host.encodeFunctionData('managePoolPosition', args);
      if (fault === 'outer-suffix') f.funding.data += '00';
      if (fault === 'ciphertext') { const changed = [...f.topInputs]; changed[0] = { ...changed[0], ciphertext: { ciphertextHigh: 99n, ciphertextLow: 10n } };
        const changedPreview = encodePreparedPoolFundingPreview(f.pair.marketId, f.id, changed, f.packed);
        f.funding.data = encodePreparedPoolTopUp(f.pair.marketId, f.id, changedPreview, context, f.ownerContext, changed, f.packed); }
      if (fault === 'preview-id') f.funding.previewData = encodePreparedPoolFundingPreview(f.pair.marketId, 44n, f.topInputs, f.packed);
      await expect(fault === 'creation-method' ? f.adapter.submitPoolFunding(f.funding as never) : f.adapter.submitPoolTopUpFunding(f.funding as never)).rejects.toThrow();
      expect(f.transport.send).not.toHaveBeenCalled(); expect(f.values.size).toBe(0);
    });
  it.each(['id', 'creation', 'market', 'suffix', 'inner-suffix'] as const)('rejects top-up preview %s mutation', async fault => {
    const f = topUpFixture(1, true);
    if (fault === 'id') f.prepared.data = encodePreparedPoolFundingPreview(f.pair.marketId, 44n, f.topInputs, f.packed);
    if (fault === 'creation') f.prepared.data = encodePreparedPoolFundingPreview(f.pair.marketId, 0n, inputs);
    if (fault === 'market') f.prepared.data = encodePreparedPoolFundingPreview(resolvePreparedDexScope(candidateKey).candidate.pairs[0].marketId, f.id, f.topInputs, f.packed);
    if (fault === 'suffix') f.prepared.data += '00';
    if (fault === 'inner-suffix') { const host = new Interface(PREPARED_POOL_FUNDING_ABI), args = [...host.decodeFunctionData('previewPoolFunding', f.prepared.data)];
      args[2] += '00'; f.prepared.data = host.encodeFunctionData('previewPoolFunding', args); }
    await expect(f.adapter.submitPoolTopUpPreview(f.prepared as never)).rejects.toThrow(); expect(f.transport.send).not.toHaveBeenCalled();
  });
  it.each([0n, 79_200_001n, 100_000_001n])('rejects top-up estimate %s before signing or journal reservation', async estimate => {
    const f = topUpFixture(0, true); f.transport.estimateGas.mockResolvedValue(estimate);
    await expect(f.adapter.submitPoolTopUpFunding(f.funding as never)).rejects.toThrow('estimate');
    expect(f.transport.send).not.toHaveBeenCalled(); expect(f.values.size).toBe(0);
  });
  it('holds a top-up whose canonical transaction-index proof fails', async () => {
    const f = topUpFixture(0, true), sent = await f.adapter.submitPoolTopUpFunding(f.funding as never);
    f.transport.verifyCanonicalInclusion.mockRejectedValue(new CurrentPoolProofMismatch('Canonical transaction index changed'));
    await expect(sent.recover()).rejects.toThrow('index');
    expect(f.funding.readFunding).not.toHaveBeenCalled(); expect(JSON.parse(f.values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY)!).verificationBlocked).toBe(true);
  });
  it.each(['action', 'zero-context', 'inner-suffix', 'short-signature'] as const)('rejects malformed top-up %s on metadata reload', async fault => {
    const f = topUpFixture(0, true); await f.adapter.submitPoolTopUpFunding(f.funding as never);
    const host = new Interface(PREPARED_POOL_FUNDING_ABI), coder = AbiCoder.defaultAbiCoder();
    const args = [...host.decodeFunctionData('managePoolPosition', f.transaction().data)];
    if (fault === 'action') args[2] = 1;
    if (fault === 'zero-context') args[1] = toBeHex(0n, 32);
    if (fault === 'inner-suffix') args[3] += '00';
    if (fault === 'short-signature') { const inner = [...coder.decode(['bytes32', 'bytes'], args[3])];
      const wide = 'tuple(tuple(uint256 ciphertextHigh,uint256 ciphertextLow) ciphertext,bytes signature)';
      inner[1] = coder.encode([`${wide}[2]`, f.packed ? wide : 'tuple(uint256 ciphertext,bytes signature)[2]'],
        [[{ ...f.topInputs[0], signature: '0x11' }, f.topInputs[1]], f.packed ? f.topInputs[2] : f.topInputs.slice(2)]);
      args[3] = coder.encode(['bytes32', 'bytes'], inner); }
    f.transaction().data = host.encodeFunctionData('managePoolPosition', args);
    const pending = JSON.parse(f.values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY)!);
    f.values.set(CURRENT_DEX_PENDING_ATTEMPT_KEY, JSON.stringify({ ...pending, callHash: keccak256(f.transaction().data) }));
    await expect(f.make({}, candidateKey).recoverPendingPoolAttempt()).rejects.toThrow();
    expect(JSON.parse(f.values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY)!).verificationBlocked).toBe(true);
    expect(f.funding.readFunding).not.toHaveBeenCalled(); expect(f.transport.send).toHaveBeenCalledOnce();
  });
  it.each(['preview', 'fund'])('keeps real prepared %s admission held before nonce or send', async phase => {
    const f = preparedFixture();
    await expect(phase === 'preview' ? f.adapter.submitPoolPreview(f.prepared as never) : f.adapter.submitPoolFunding(f.funding as never)).rejects.toThrow(candidateKey==='cheap-history'?'App signing hold remains active':'native App submission admission is absent');
    expect(f.transport.readNonce).not.toHaveBeenCalled(); expect(f.transport.estimateGas).not.toHaveBeenCalled(); expect(f.transport.send).not.toHaveBeenCalled(); expect(f.values.size).toBe(0);
  });
  it.each([0, 1, 2, 3, 4, 5])('keeps exact prepared calldata and live pre-funding checks for market%i', async index => {
    const f = preparedFixture(index, true), sent = await f.adapter.submitPoolFunding(f.funding as never);
    expect(frozenCore.encodeFunctionData('createPoolPosition', frozenCore.decodeFunctionData('createPoolPosition', f.funding.data))).toBe(f.funding.data);
    expect(frozenCore.encodeFunctionData('previewPoolFunding', frozenCore.decodeFunctionData('previewPoolFunding', f.prepared.data))).toBe(f.prepared.data);
    expect(f.transport.send).toHaveBeenCalledWith(expect.objectContaining({ to: getAddress(f.c.core), data: f.funding.data }), expect.any(Function));
    expect(f.funding.assertBeforeFunding).toHaveBeenCalledTimes(3); expect(f.requireFunding).toHaveBeenCalledTimes(3);
    await expect(sent.recover()).resolves.toBe(f.funded);
    expect(f.values.has(CURRENT_DEX_PENDING_ATTEMPT_KEY)).toBe(false);
  });
  it.each(['market', 'tokens', 'old-ABI', 'context', 'before-fund'])('rejects %s mismatch before signing', async fault => {
    const f = preparedFixture(3, true);
    if (fault === 'market') f.funding.intent.marketId = resolvePreparedDexScope(candidateKey).candidate.pairs[0].marketId;
    if (fault === 'tokens') f.funding.intent.poolTokens = resolvePreparedDexScope(candidateKey).candidate.pairs[0].tokens;
    if (fault === 'old-ABI') f.funding.data = fundingData;
    if (fault === 'context') f.funding.previewContext = blockHash;
    if (fault === 'before-fund') f.funding.assertBeforeFunding.mockRejectedValue(new CurrentPoolProofMismatch('Financial state changed'));
    await expect(f.adapter.submitPoolFunding(f.funding as never)).rejects.toThrow();
    expect(f.transport.send).not.toHaveBeenCalled(); expect(f.values.size).toBe(0);
  });
  it('retains the exact private recovery closure for the same live owner session', async () => {
    const f = preparedFixture(1, true); await f.adapter.submitPoolFunding(f.funding as never);
    await expect(f.make(undefined, candidateKey).recoverCurrentPreparedPoolFundingResult()).resolves.toBe(f.funded);
    expect(f.funding.readFunding).toHaveBeenCalledOnce(); expect(f.transport.send).toHaveBeenCalledOnce();
  });
  it.each(['private', 'canonical'])('blocks known %s proof failure across adapter recovery', async fault => {
    const f = preparedFixture(2, true), sent = await f.adapter.submitPoolFunding(f.funding as never);
    f.funding.readFunding.mockImplementationOnce(async () => {
      if (fault === 'private') throw new CurrentPoolProofMismatch('Protected Limit changed');
      f.receipt.logs.push({ address: f.c.core, topics: [], data: '0x' }); return f.funded;
    });
    await expect(sent.recover()).rejects.toThrow();
    const record = JSON.parse(f.values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY)!); expect(record.verificationBlocked).toBe(true);
    await expect(f.make(undefined, candidateKey).recoverPendingPoolAttempt()).resolves.toMatchObject({ verificationBlocked: true, privateAccountingVerified: false });
    expect(f.transport.send).toHaveBeenCalledOnce();
  });
  it('rejects changed candidate metadata in the retained Pool recovery closure', async () => {
    const f = preparedFixture(0, true), sent = await f.adapter.submitPoolPreview(f.prepared as never), p = JSON.parse(f.values.get(CURRENT_DEX_PENDING_ATTEMPT_KEY)!);
    f.values.set(CURRENT_DEX_PENDING_ATTEMPT_KEY, JSON.stringify({ ...p, graph: `0x${'ab'.repeat(32)}` }));
    await expect(sent.recover()).rejects.toThrow('pending attempt changed');
    expect(f.prepared.readPreview).not.toHaveBeenCalled(); expect(f.values.size).toBe(1);
  });
});


