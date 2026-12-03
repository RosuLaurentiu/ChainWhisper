const browserContexts = vi.hoisted(() => new WeakMap<object,{owner:string;guard:()=>void}>());
import { afterEach, describe, expect, it, vi } from 'vitest';
const beta = vi.hoisted(() => ({ active: false }));
vi.mock('./currentDexOwnerBetaPolicy', async importOriginal => {
  const actual = await importOriginal<typeof import('./currentDexOwnerBetaPolicy')>();
  return { ...actual, isCurrentOwnerBeta: (graph: string, owner: string) => beta.active && graph === actual.CURRENT_OWNER_BETA.graph && owner.toLowerCase() === actual.CURRENT_OWNER_BETA.owner };
});
vi.mock('../features/wallet/ownerCotiMetaMaskCapability',()=>({hasCurrentDexBrowserSigner:(signer:object|undefined,owner:string)=>{const row=signer&&browserContexts.get(signer);if(!row||row.owner!==owner.toLowerCase())return false;row.guard();return true;}}));
const bindCurrentDexBrowserSigner=(signer:object,owner:string,_chain:bigint,guard:()=>void)=>{browserContexts.set(signer,{owner:owner.toLowerCase(),guard});};
afterEach(() => { beta.active = false; });
import { assertCurrentD06AppAuthority, assertCurrentAppSharedFundingAuthority, assertCurrentAppLimitAuthority, assertCurrentAppPoolAuthority, assertCurrentAppPoolAllowanceCleanupAuthority, CURRENT_APP_POOL_ENGINEERING_OWNERS, isCurrentAppLimitTopUpRepair, assertCurrentAppSigningCount, currentAppSigningStartLimit, CURRENT_APP_SWAP_OWNER, CURRENT_APP_REPLACEMENT_TRIAL } from './currentDexC1SwapPolicy';
import { assertCurrentSwapCandidate } from './currentDexNativeSwapPolicy';
import { STAGED_SHARED_HISTORY_DEX_CANDIDATE as history } from './dexV2Deployment';
import { CURRENT_APP_PARTIAL_REFUND_TRIAL, hasCurrentPartialRefundProof } from './currentDexC1SwapPolicy';
import { CW235_DESKTOP_RELEASE } from './cw235DesktopRelease';
import { STAGED_BUILD13_DEX_CANDIDATE } from './currentDexBuild13Candidate';

const partialRefundPrior = [
  ['token-funding',148,'0x5de03c3f32ef5d7334d1a4541d9f03020dc3ec43931289af7551c563b7038e82'],
  ['quote',149,'0x6ad6c432b2d25a11a32bbc2bb16ebd0ee920f876da37fcc0b0857d8026b55874'],
  ['accept',150,'0x70a2e7345f4e192144b7120e56ff3e5ca2de45af7d3ccce55372a6d47d704f11'],
  ['recover',151,'0x63c23cf27c534f777428e61d3be280867a5f9ee57b1660c03c4457864331a13d'],
  ['token-funding',152,'0x904fcfd8ec833aaf8a6b213ca1de020b2ed5e1814acb9b6219c8f03e16ffe488'],
  ['quote',153,'0xdc7b017f0221f7eafe4a2cea43fe9c7db8c0262dea2461d8cedc864155c859dc'],
  ['accept',154,'0x10f7ac072e6a3b456c08df45b434ee075538899b128270a6603e54b4816f1bbe'],
  ['token-funding',162,'0xf5ceb9ebb0c8c24ef65f3746254574f5525ec6179ddc92379bd0e64b3f1fa708'],
  ['quote',163,'0x26dcfd82ad6dc1fd2da514ec0079bd5a6e9a4765a30f3b5d454ea76549458fe6'],
  ['quote',164,'0xb95911ec63dd48c89c266faa2498640f80edecb9afe9aefea9b23018266fe432'],
  ['accept',165,'0x2af62aa18799348b848617c93a64515f482d7179b610a209d6a8aa684dc655e2']
].map(([phase,nonce,hash])=>({phase:phase as string,nonce:nonce as number,hash:hash as string,scope:`quote:0x${'77'.repeat(32)}`}));

// A graph of no admitted candidate. Each policy keeps it held.
const other = { graph: '00'.repeat(32) };
describe('current App signing authority', () => {
  it('retains all eleven starts and admits six more only after exact completed Fast7 proof',()=>{
    expect(CURRENT_APP_PARTIAL_REFUND_TRIAL).toMatchObject({approvedAt:1792441435n,expiresAt:1792448635n,
      maximumInput:3n,additionalSigningStarts:6,retainedLedgerStarts:11,maximumSigningStarts:17,
      additionalOwnerGas:235_000_000n,additionalOwnerCommitmentWei:11_750_000_000_000_000n});
    expect(hasCurrentPartialRefundProof(history.graph,CURRENT_APP_SWAP_OWNER,partialRefundPrior)).toBe(true);
    expect(currentAppSigningStartLimit(history.graph,CURRENT_APP_SWAP_OWNER,partialRefundPrior,8)).toBe(17);
    expect(hasCurrentPartialRefundProof(history.graph,CURRENT_APP_SWAP_OWNER,partialRefundPrior.slice(0,10))).toBe(false);
    for(let i=0;i<11;i++)for(const changed of [{hash:`0x${'99'.repeat(32)}`},{nonce:999}]) {
      const rows=partialRefundPrior.map((row,index)=>index===i?{...row,...changed}:row);
      expect(hasCurrentPartialRefundProof(history.graph,CURRENT_APP_SWAP_OWNER,rows)).toBe(false);
      expect(currentAppSigningStartLimit(history.graph,CURRENT_APP_SWAP_OWNER,rows,8)).not.toBe(17);
    }
    for(const scope of ['',undefined,`quote:0x${'88'.repeat(32)}`])expect(hasCurrentPartialRefundProof(history.graph,CURRENT_APP_SWAP_OWNER,
      partialRefundPrior.map((row,i)=>i===10?{...row,scope}:row))).toBe(false);
    for(const [graph,owner] of [[other.graph,CURRENT_APP_SWAP_OWNER],[history.graph,history.core],
      [history.graph,'0x8b749251cf1f712d4e39fd048c53394af03e10be']]){
      expect(hasCurrentPartialRefundProof(graph,owner,partialRefundPrior)).toBe(false);
      expect(currentAppSigningStartLimit(graph,owner,partialRefundPrior,8)).toBe(8);
    }
  });
  it('caps only the new six starts and rejects duplicate phases, faucet and Pool actions',()=>{
    for(const [phase,maximum] of [['quote',1],['accept',1],['cancel',1],['recover',1],['token-funding',2]] as const){
      const suffix=Array.from({length:maximum-1},()=>({phase}));
      expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,phase,[...partialRefundPrior,...suffix])).not.toThrow();
      expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,phase,[...partialRefundPrior,...suffix,{phase}])).toThrow('reserved');
    }
    for(const phase of ['token-faucet','pool-create','pool-snapshot','unknown','constructor','__proto__'])
      expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,phase,partialRefundPrior)).toThrow('reserved');
    const suffix=['token-funding','quote','accept','cancel','recover','token-funding'].map(phase=>({phase}));
    expect(currentAppSigningStartLimit(history.graph,CURRENT_APP_SWAP_OWNER,[...partialRefundPrior,...suffix],8)).toBe(17);
    for(const phase of ['quote','accept','cancel','recover','token-funding'])
      expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,phase,[...partialRefundPrior,...suffix])).toThrow('reserved');
    expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,'accept',
      [...partialRefundPrior,{phase:'quote'},{phase:'quote'}])).toThrow('reserved');
  });
  it('limits the approved top-up receipt repair to its exact owner, candidate, mined identity and amount',()=>{
    const proof={graph:'7b67bcbb7c5941a24471e62ba5a0d939c0800671b0bf121e81bad14cca737456',owner:CURRENT_APP_SWAP_OWNER,core:'0xab5374daddea783c3e58de19db497b54c79fd4cc',hash:'0x99d43c33f95061f794fe6ead07e2eb2c2305653788974235398b70d797347a5f',nonce:205,blockNumber:10152730,blockHash:'0x8c96934c343ac7193f3cb35679e327bb858208b01b42ba7c573f4f445d7a89fa',positionId:55n,amount:250000n};
    expect(isCurrentAppLimitTopUpRepair(proof)).toBe(true);
    for(const change of [{graph:other.graph},{owner:history.core},{core:CURRENT_APP_SWAP_OWNER},{hash:`0x${'99'.repeat(32)}`},{nonce:206},{blockNumber:10152729},{blockHash:`0x${'88'.repeat(32)}`},{positionId:54n},{amount:250001n}])expect(isCurrentAppLimitTopUpRepair({...proof,...change})).toBe(false);
  });
  it('limits zero-allowance cleanup to the current graph and admitted Pool owners', () => {
    for (const owner of CURRENT_APP_POOL_ENGINEERING_OWNERS) expect(() => assertCurrentAppPoolAllowanceCleanupAuthority(history.graph, owner)).not.toThrow();
    expect(() => assertCurrentAppPoolAllowanceCleanupAuthority(other.graph, CURRENT_APP_SWAP_OWNER)).toThrow('hold');
    expect(() => assertCurrentAppPoolAllowanceCleanupAuthority(history.graph, history.core)).toThrow('hold');
    expect(() => assertCurrentAppPoolAuthority(history.graph, { owner: CURRENT_APP_SWAP_OWNER, action: 'create' })).toThrow('hold');
    expect(() => assertCurrentAppSigningCount(history.graph, CURRENT_APP_SWAP_OWNER, 'quote', [{ phase: 'quote' }])).toThrow('reserved');
  });
  it('admits authorized owner funding for four tokens without renewing consumed swaps', () => {
    for (const token of history.tokenMetadata) for (const action of ['initial', 'refill']) {
      expect(() => assertCurrentAppSharedFundingAuthority(history.graph, CURRENT_APP_SWAP_OWNER, token.address, action)).not.toThrow();
      for (const invalid of [
        [other.graph, CURRENT_APP_SWAP_OWNER, token.address, action],
        [history.graph, history.core, token.address, action],
        [history.graph, CURRENT_APP_SWAP_OWNER, history.core, action],
        [history.graph, CURRENT_APP_SWAP_OWNER, token.address, 'approve']
      ]) expect(() => assertCurrentAppSharedFundingAuthority(...invalid as [string, string, string, string])).toThrow('held');
    }
    expect(() => assertCurrentAppSigningCount(history.graph, CURRENT_APP_SWAP_OWNER, 'quote', [{ phase: 'quote' }])).toThrow('reserved');
  });
  it('admits the owner-authorized current engineering swap with the same finite terms', () => {
    const scope={principal:CURRENT_APP_SWAP_OWNER,destination:CURRENT_APP_SWAP_OWNER,profile:'cheap-async',
      inputToken:history.tokenMetadata[0].address,outputToken:history.tokenMetadata[1].address,maximumInput:1_000_000n};
    for(const profile of ['cheap-async','fast-pool'])expect(()=>assertCurrentD06AppAuthority(history.graph,{...scope,profile})).not.toThrow();
    for(const change of [{principal:history.core},{destination:'0x8b749251cf1f712d4e39fd048c53394af03e10be'},
      {inputToken:scope.outputToken},{maximumInput:1_000_001n},{maximumInput:0n},{profile:'pool'}])
      expect(()=>assertCurrentD06AppAuthority(history.graph,{...scope,...change})).toThrow('hold');
    expect(()=>assertCurrentAppLimitAuthority(history.graph,{owner:history.core,action:'refresh'})).toThrow('hold');
  });
  it('keeps current owner Quote and allowance limits separate from consumed legacy trials', () => {
    expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,'quote',[])).not.toThrow();
    expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,'quote',[{phase:'quote'}])).toThrow('reserved');
    expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,'token-funding',[{phase:'token-funding'}])).toThrow('reserved');
    expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,'token-faucet',[])).toThrow('reserved');
    const old=[{phase:'quote',hash:CURRENT_APP_REPLACEMENT_TRIAL.quoteHash},{phase:'cancel',hash:CURRENT_APP_REPLACEMENT_TRIAL.cancelHash}];
    expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,'quote',old)).toThrow('reserved');
  });
  it('permits only one replacement Quote and allowance after the exact approved current recovery', () => {
    const prior=[{phase:'token-funding',hash:'0x5de03c3f32ef5d7334d1a4541d9f03020dc3ec43931289af7551c563b7038e82'},
      {phase:'quote',hash:'0x6ad6c432b2d25a11a32bbc2bb16ebd0ee920f876da37fcc0b0857d8026b55874'},
      {phase:'accept',hash:'0x70a2e7345f4e192144b7120e56ff3e5ca2de45af7d3ccce55372a6d47d704f11'},
      {phase:'recover',hash:'0x63c23cf27c534f777428e61d3be280867a5f9ee57b1660c03c4457864331a13d'}];
    for(const phase of ['quote','token-funding']){
      expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,phase,prior)).not.toThrow();
      expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,phase,[...prior,{phase}])).toThrow('reserved');
      expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,phase,prior.slice(0,3))).toThrow('reserved');
    }
    expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,'token-faucet',prior)).toThrow('reserved');
    expect(currentAppSigningStartLimit(history.graph,CURRENT_APP_SWAP_OWNER,prior,8)).toBe(8);
    for(let i=0;i<4;i++)expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,'quote',
      prior.map((row,index)=>index===i?{...row,hash:`0x${'99'.repeat(32)}`}:row))).toThrow('reserved');
  });
  it('bounds engineering Pool funding and keeps other owners and phases held', () => {
    const owner='0x8b749251cf1f712d4e39fd048c53394af03e10be';
    const scope={owner,action:'create' as const,budgets:[1_000_000n,1_000_000n] as const,classId:0n,tolerance:[1n,200n] as const};
    for(const classId of [0n,1n,2n,3n,4n,5n,6n])expect(()=>assertCurrentAppPoolAuthority(history.graph,{...scope,classId})).not.toThrow();
    for(const changes of [{owner:'0x4444444444444444444444444444444444444444'},{owner:history.core},{budgets:[0n,1n] as const},{budgets:[1n,1_000_001n] as const},
      {budgets:undefined},{classId:7n},{tolerance:[2n,100n] as const},{tolerance:[1n,0n] as const},{action:'quote' as never}])
      expect(()=>assertCurrentAppPoolAuthority(history.graph,{...scope,...changes})).toThrow('hold');
    expect(()=>assertCurrentAppPoolAuthority(other.graph,scope)).toThrow('hold');
    for(const action of ['top-up','approve-top-up','clear-top-up'] as const){
      expect(()=>assertCurrentAppPoolAuthority(history.graph,{...scope,action,positionId:11n})).not.toThrow();
      expect(()=>assertCurrentAppPoolAuthority(history.graph,{...scope,action})).toThrow('hold');
    }
    for(const action of ['snapshot','withdraw','close','activate','resume'] as const){
      expect(()=>assertCurrentAppPoolAuthority(history.graph,{owner,action,positionId:11n})).not.toThrow();
      expect(()=>assertCurrentAppPoolAuthority(history.graph,{owner,action,positionId:7n})).toThrow('hold');
    }
    expect(()=>assertCurrentAppPoolAuthority(history.graph,{owner,action:'transfer',positionId:11n,recipient:'0xdc9f6af38d2cab7b298bbcd807e521ef71ef5d91'})).not.toThrow();
    for(const recipient of [owner,'0x4444444444444444444444444444444444444444',history.core,undefined])
      expect(()=>assertCurrentAppPoolAuthority(history.graph,{owner,action:'transfer',positionId:11n,recipient})).toThrow('hold');
    expect(()=>assertCurrentD06AppAuthority(history.graph)).toThrow('hold');
  });
  it('retains the approved current-wallet Pool journey without renewed swap authority', () => {
    const owner = CURRENT_APP_SWAP_OWNER, recipient = '0x8b749251cf1f712d4e39fd048c53394af03e10be';
    expect(() => assertCurrentAppPoolAuthority(history.graph, { owner, action: 'create',
      budgets: [1_000_000n, 1_000_000n], classId: 0n, tolerance: [1n, 100n] })).not.toThrow();
    for (const action of ['snapshot', 'withdraw', 'close', 'activate', 'resume'] as const)
      expect(() => assertCurrentAppPoolAuthority(history.graph, { owner, action, positionId: 20n })).not.toThrow();
    expect(() => assertCurrentAppPoolAuthority(history.graph, { owner, action: 'transfer', positionId: 20n, recipient })).not.toThrow();
    expect(() => assertCurrentAppPoolAuthority(history.graph, { owner: recipient, action: 'transfer', positionId: 20n, recipient: owner })).not.toThrow();
    expect(() => assertCurrentAppSigningCount(history.graph, owner, 'quote', [{ phase: 'quote' }])).toThrow('reserved');
  });
  it.each(['0x8b749251cf1f712d4e39fd048c53394af03e10be',CURRENT_APP_SWAP_OWNER])('bounds authorized Limit owner %s without general-wallet or renewed swap authority', owner => {
    for (const action of ['create','topup','approve-create','approve-topup'] as const) {
      expect(()=>assertCurrentAppLimitAuthority(history.graph,{owner,action,amount:1_000_000n})).not.toThrow();
      for (const amount of [undefined,0n,-1n,1_000_001n]) expect(()=>assertCurrentAppLimitAuthority(history.graph,{owner,action,amount})).toThrow('hold');
    }
    for (const action of ['snapshot','refresh','claim','pause','resume','close','reprice'] as const) {
      expect(()=>assertCurrentAppLimitAuthority(history.graph,{owner,action})).not.toThrow();
      expect(()=>assertCurrentAppLimitAuthority(history.graph,{owner:history.core,action})).toThrow('hold');
      expect(()=>assertCurrentAppLimitAuthority(history.graph,{owner,action,amount:1n})).toThrow('hold');
      expect(()=>assertCurrentAppLimitAuthority(other.graph,{owner,action})).toThrow('hold');
    }
    expect(()=>assertCurrentAppLimitAuthority(history.graph,{owner:history.core,action:'refresh'})).toThrow('hold');
    expect(()=>assertCurrentAppLimitAuthority(history.graph,{owner,action:'quote' as never})).toThrow('hold');
    expect(()=>assertCurrentD06AppAuthority(history.graph)).toThrow('hold');
    expect(()=>assertCurrentAppSigningCount(history.graph,CURRENT_APP_SWAP_OWNER,'quote',[{phase:'quote'}])).toThrow('reserved');
  });
  it('retains the qualified engineering 7b67 swap modes and keeps other phases held', () => {
    const owner = '0x8b749251cf1f712d4e39fd048c53394af03e10be';
    const scope = { principal: owner, destination: owner, profile: 'cheap-async',
      inputToken: history.tokenMetadata[0].address, outputToken: history.tokenMetadata[1].address, maximumInput: 1_000_000n };
    expect(() => assertCurrentD06AppAuthority(history.graph, scope)).not.toThrow();
    expect(() => assertCurrentD06AppAuthority(history.graph, {...scope,profile:'fast-pool'})).not.toThrow();
    expect(() => assertCurrentSwapCandidate(history, scope)).not.toThrow();
    for (const changes of [{ principal: CURRENT_APP_SWAP_OWNER },
      { principal: history.core }, { destination: history.core }, { profile: 'other' },
      { inputToken: scope.outputToken }, { outputToken: scope.inputToken }, { maximumInput: 1_000_001n }, { maximumInput: 0n }]) {
      expect(() => assertCurrentD06AppAuthority(history.graph, { ...scope, ...changes })).toThrow('signing hold');
    }
    expect(() => assertCurrentD06AppAuthority(history.graph)).toThrow('signing hold');
    expect(() => assertCurrentAppSigningCount(history.graph, owner, 'quote', [{ phase: 'quote' }])).toThrow('reserved');
    expect(() => assertCurrentAppSigningCount(history.graph, owner, 'token-funding', [{ phase: 'token-funding' }])).toThrow('reserved');
  });
});

describe('Decision-030 selected owner terms', () => {
  it('admits any actual browser wallet for current Pool, Limit and four-token funding while preserving engineering holds',()=>{
    const owner=`0x${'cd'.repeat(20)}`,signer={};bindCurrentDexBrowserSigner(signer,owner,7082400n,()=>{});
    const pool={owner,action:'create' as const,budgets:[100_000_000n,100_000_000n] as const,classId:6n,tolerance:[1n,200n] as const};
    expect(()=>assertCurrentAppPoolAuthority(history.graph,pool,signer)).not.toThrow();
    expect(()=>assertCurrentAppPoolAuthority(history.graph,pool)).toThrow();
    expect(()=>assertCurrentAppPoolAuthority(history.graph,{owner,action:'snapshot',positionId:1n},signer)).not.toThrow();
    expect(()=>assertCurrentAppPoolAllowanceCleanupAuthority(history.graph,owner,signer)).not.toThrow();
    expect(()=>assertCurrentAppLimitAuthority(history.graph,{owner,action:'create',amount:100_000_000n},signer)).not.toThrow();
    expect(()=>assertCurrentAppLimitAuthority(history.graph,{owner,action:'create',amount:100_000_000n})).toThrow();
    for(const token of history.tokenMetadata)for(const action of ['initial','refill'])expect(()=>assertCurrentAppSharedFundingAuthority(history.graph,owner,token.address,action,signer)).not.toThrow();
    expect(()=>assertCurrentAppSharedFundingAuthority(history.graph,owner,history.core,'initial',signer)).toThrow();
    expect(()=>assertCurrentAppPoolAuthority(other.graph,pool,signer)).toThrow();
  });
  it('admits all six direct pairs and modes above the former trial amount cap', () => {
    beta.active = true;
    const signer={};bindCurrentDexBrowserSigner(signer,CURRENT_APP_SWAP_OWNER,7082400n,()=>{});
    for (const pair of history.pairs) for (const tokens of [pair.tokens, [...pair.tokens].reverse()]) for (const profile of ['fast-pool','cheap-async']) {
      const scope = { principal: CURRENT_APP_SWAP_OWNER, destination: CURRENT_APP_SWAP_OWNER, inputToken: tokens[0], outputToken: tokens[1], maximumInput: 100_000_000n, profile };
      expect(() => assertCurrentD06AppAuthority(history.graph,scope,signer)).not.toThrow();
      for (const change of [{ maximumInput:1n<<256n },{ maximumInput:0n },{ inputToken:scope.outputToken },{ destination:history.core },{ principal:history.core },{ inputToken:history.core },{ profile:'intermediate' }]) {
        expect(() => assertCurrentD06AppAuthority(history.graph,{...scope,...change},signer)).toThrow();
      }
      expect(() => assertCurrentD06AppAuthority(other.graph,scope,signer)).toThrow();
    }
  });
  it('removes owner Pool/Limit trial amount caps while retaining other actor limits', () => {
    beta.active = true;
    const signer={};bindCurrentDexBrowserSigner(signer,CURRENT_APP_SWAP_OWNER,7082400n,()=>{});
    const pool = { owner:CURRENT_APP_SWAP_OWNER, action:'create' as const, budgets:[100_000_000n,100_000_000n] as const, classId:0n, tolerance:[1n,200n] as const };
    expect(() => assertCurrentAppPoolAuthority(history.graph,pool,signer)).not.toThrow();
    expect(() => assertCurrentAppPoolAuthority(history.graph,{...pool,budgets:[1n<<256n,1n]},signer)).toThrow();
    expect(() => assertCurrentAppPoolAuthority(history.graph,{...pool,owner:CURRENT_APP_POOL_ENGINEERING_OWNERS[0]})).toThrow();
    expect(() => assertCurrentAppPoolAuthority(history.graph,{owner:CURRENT_APP_SWAP_OWNER,action:'transfer',positionId:50n,recipient:history.core})).toThrow();
    for (const action of ['create','topup','approve-create','approve-topup'] as const) {
      expect(() => assertCurrentAppLimitAuthority(history.graph,{owner:CURRENT_APP_SWAP_OWNER,action,amount:100_000_000n},signer)).not.toThrow();
      expect(() => assertCurrentAppLimitAuthority(history.graph,{owner:CURRENT_APP_SWAP_OWNER,action,amount:1n<<256n},signer)).toThrow();
    }
  });
});

it('does not migrate the Build 13 signing grant when CW-233 is selected', async () => {
  const { graph } = CW235_DESKTOP_RELEASE.dex;
  vi.resetModules();
  vi.doMock('./selectedCurrentDexCandidate', () => ({ STAGED_SHARED_HISTORY_DEX_CANDIDATE: CW235_DESKTOP_RELEASE.dex }));
  try {
    const policy = await import('./currentDexC1SwapPolicy');
    const owner = policy.CURRENT_APP_SWAP_OWNER;
    const [inputToken, outputToken] = STAGED_BUILD13_DEX_CANDIDATE.pairs[0].tokens;
    const signer = {};
    bindCurrentDexBrowserSigner(signer, owner, 7082400n, () => undefined);
    expect(policy.hasCurrentPartialRefundProof(STAGED_BUILD13_DEX_CANDIDATE.graph, owner, partialRefundPrior)).toBe(true);
    expect(policy.hasCurrentPartialRefundProof(graph, owner, partialRefundPrior)).toBe(false);
    expect(policy.CURRENT_APP_HISTORY_ENGINEERING_AUTHORITY.graph).toBe(STAGED_BUILD13_DEX_CANDIDATE.graph);
    expect(() => policy.assertCurrentD06AppAuthority(graph, {
      principal: owner, destination: owner, profile: 'cheap-async', inputToken, outputToken, maximumInput: 1n
    })).toThrow('admission is absent');
    const candidate = CW235_DESKTOP_RELEASE.dex;
    const [cw233Input, cw233Output] = candidate.pairs[1].tokens;
    const { assertCurrentSwapCandidate: assertSelectedSwapCandidate } = await import('./currentDexNativeSwapPolicy');
    for (const profile of ['fast-pool', 'cheap-async']) {
      const scope = { principal: owner, destination: owner, profile,
        inputToken: cw233Input, outputToken: cw233Output, maximumInput: 1n };
      expect(() => assertSelectedSwapCandidate(candidate, scope, signer)).not.toThrow();
      expect(() => assertSelectedSwapCandidate(candidate, scope)).toThrow('admission is absent');
      expect(() => assertSelectedSwapCandidate(candidate, { ...scope, destination: candidate.core }, signer)).toThrow('admission is absent');
      expect(() => assertSelectedSwapCandidate(candidate, { ...scope, inputToken: cw233Output }, signer)).toThrow('admission is absent');
      expect(() => assertSelectedSwapCandidate(candidate, { ...scope, maximumInput: 1n << 256n }, signer)).toThrow('admission is absent');
      expect(() => assertSelectedSwapCandidate({ ...candidate, packageSha256: STAGED_BUILD13_DEX_CANDIDATE.packageSha256 }, scope, signer)).toThrow('identity changed');
    }
    expect(() => policy.assertCurrentAppSharedFundingAuthority(graph, owner, inputToken, 'refill', signer)).toThrow('signing is held');
    expect(() => policy.assertCurrentAppLimitAuthority(graph, { owner, action: 'snapshot' }, signer)).toThrow('admission is absent');
    expect(() => policy.assertCurrentAppPoolAuthority(graph, { owner, action: 'snapshot', positionId: 44n }, signer)).toThrow('admission is absent');
    const engineer = policy.CURRENT_APP_HISTORY_ENGINEERING_AUTHORITY.owner;
    const engineeringSigner = {};
    bindCurrentDexBrowserSigner(engineeringSigner, engineer, 7082400n, () => undefined);
    const exactRefresh = { owner: engineer, action: 'snapshot' as const, positionId: 62n, activeSnapshot: true };
    expect(() => policy.assertCurrentAppPoolAuthority(graph, exactRefresh, engineeringSigner)).not.toThrow();
    expect(() => policy.assertCurrentAppPoolAuthority(graph, { ...exactRefresh, owner }, signer)).not.toThrow();
    expect(() => policy.assertCurrentAppPoolAuthority(graph, { ...exactRefresh, owner }, engineeringSigner)).toThrow('admission is absent');
    expect(() => policy.assertCurrentAppPoolAuthority(graph, exactRefresh, {})).toThrow('admission is absent');
    expect(() => policy.assertCurrentAppPoolAuthority(graph, { ...exactRefresh, activeSnapshot: false }, engineeringSigner)).toThrow('admission is absent');
    expect(() => policy.assertCurrentAppPoolAuthority(graph, { owner, action: 'close-to-escrow', positionId: 44n }, signer)).not.toThrow();
  } finally {
    vi.doUnmock('./selectedCurrentDexCandidate');
    vi.resetModules();
  }
});
