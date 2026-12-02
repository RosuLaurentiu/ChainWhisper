'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {keccak256}=require('ethers');
const [app,project]=process.argv.slice(2);
const sha=raw=>createHash('sha256').update(raw).digest('hex');
const appPath='src/lib/cw235DesktopRelease.ts';
const appBytes=fs.readFileSync(path.join(app,appPath));
const desktop=JSON.parse(appBytes.toString('utf8').match(/const identity = (\{[\s\S]+?\}) as const/)[1]);
const servicePath='DEX Services/ChainWhisper Contracts V2/validation/candidates/cw-233-keeper-binding/keeper-public.json';
const report='ChainWhisper Contracts V2/validation/reports/';
const inputs={app:{path:'APP/'+appPath,sha256:sha(appBytes)}};
function read(key,file){
 const bytes=fs.readFileSync(path.join(project,file));inputs[key]={path:file,sha256:sha(bytes)};return JSON.parse(bytes);
}
const keeper=read('keeper',servicePath);
const marketProof=read('marketProof',report+'cw-222-cw233-recorders/cw-222-six-market-worker-binding.json');
const prices=read('priceFit',report+'cw-222-cw233-recorders/cw-233-price-worker-refresh-fit.json');
const c1=read('c1Readback',report+'cw-222-cw233-c1/cw-233-c1-readiness.json');
const matching=read('matchingReplay',report+'cw-222-cw233-occupied-limit/cw-233-matching-recovery-replay.json');
const selection=read('controllerSelection','DEX Services/deployment/runtime-selection.json');
const same=(a,b)=>a.toLowerCase()===b.toLowerCase();
const {dex}=desktop;
assert.equal(dex.graph,'ce0ed1021eb174ff07e651564200ae5962ea1c449ac0293cbbadb0aceba086c5');
assert.equal(desktop.componentsManifestSha256,'0c16f18a63e1c002bac269cc9aa6c5ff9bfe9b015444db49de32786e34f0b6cb');
assert.equal(desktop.releaseAdmission,false);
assert.equal(dex.readyToSign,false);
assert([keeper.identity,marketProof,prices,c1,matching].every(x=>x.graph===dex.graph&&same(x.core,dex.core)));
assert.equal(keeper.identity.package,dex.packageSha256);
assert.equal(keeper.genesis,dex.genesisHash);assert.equal(marketProof.chainId,dex.chainId);
assert.equal(prices.genesis,dex.genesisHash);assert.equal(c1.genesis,dex.genesisHash);
assert.equal(inputs.keeper.sha256,matching.bindingSha256);assert.equal(inputs.keeper.sha256,prices.bindingSha256);
assert.equal(desktop.dexRecorders.workerInputsSha256,prices.inputSha256);
assert([dex.pairs,keeper.pairs,marketProof.results,desktop.dexRecorders.manifests,prices.refreshFit,c1.markets].every(x=>x.length===6));
const coreRow=dex.runtimes.find(row=>row[0]==='ChainWhisperDexCore');
assert(same(coreRow[1],dex.core));assert.equal(coreRow[2],marketProof.coreHash);
const marketData=dex.pairs.map((pair,index)=>{
 const id=String(index+1);
 const records=[pair,keeper.pairs[index],marketProof.results[index],desktop.dexRecorders.manifests[index],prices.refreshFit[index],c1.markets[index]];
 assert(records.every(x=>x.canonicalId===id&&(x.market??x.marketId)===pair.marketId));
 const [,k,m,rec,fit,work]=records;
 assert(same(k.engine,pair.engine)&&same(m.engine,pair.engine)&&same(k.terms,pair.poolTerms)&&same(m.terminal.address,k.terminal));
 assert.deepEqual(k.tokens.map(x=>x.toLowerCase()),pair.tokens.map(x=>x.toLowerCase()));
 assert.deepEqual([rec.token0,rec.token1].map(x=>x.toLowerCase()),pair.tokens.map(x=>x.toLowerCase()));
 assert(same(rec.source,dex.core)&&same(rec.address,m.price.address));
 assert(rec.sourceRuntimeHash===coreRow[2]&&rec.runtimeHash===m.price.runtimeHash&&rec.sourceGraph===dex.graph);
 assert(fit.status==='estimated'&&BigInt(fit.gas)<BigInt(fit.gasCap));
 return {canonicalId:id,market:pair.marketId,engine:pair.engine,terms:pair.poolTerms,terminal:k.terminal,
  recorder:rec.address,recorderRuntime:rec.runtimeHash,priceRefreshGas:fit.gas,priceGasCap:fit.gasCap,c1ObservedOwner:work.owner,c1InitializedAtPriorRead:work.initialized};
});
const expected=new Map();
const add=(address,hash,area)=>{
 assert(/^0x[0-9a-f]{40}$/i.test(address)&&/^0x[0-9a-f]{64}$/i.test(hash),'non-address '+area);
 const key=address.toLowerCase(), old=expected.get(key);
 if(old){assert.equal(old.hash,hash.toLowerCase(),key);old.areas.add(area);}
 else expected.set(key,{hash:hash.toLowerCase(),areas:new Set([area])});
};
for(const [,address,hash] of [...dex.runtimes,...dex.companions,...dex.pairs.flatMap(x=>x.companions)])add(address,hash,'dex');
for(const [address,hash] of dex.tokens)add(address,hash,'dex-tokens');
for(const [address,hash] of keeper.code)add(address,hash,'keeper');
for(const row of marketData)add(row.recorder,row.recorderRuntime,'recorders');
for(const x of desktop.p2p.components)add(x.address,x.runtimeBytecodeHash,'p2p');
for(const x of Object.values(desktop.chat))add(x.address,x.runtimeBytecodeHash,'chat');
assert(selection.graph!==dex.graph&&keeper.profile.readyForRuntime===false&&c1.readyToStart===false);
const allowed=new Set(['eth_chainId','eth_getBlockByNumber','eth_getCode']);
let count=0;
async function rpc(method,params=[]){
 assert(allowed.has(method)&&count<95);const id=++count;
 const response=await fetch('https://testnet.coti.io/rpc',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},
 body:JSON.stringify({jsonrpc:'2.0',id,method,params}),signal:AbortSignal.timeout(12000)});
 assert.equal(response.status,200);const body=await response.json();assert.equal(body.id,id);assert(!body.error,method+' RPC '+body.error?.code);return body.result;
}
(async()=>{
 assert.equal(String(BigInt(await rpc('eth_chainId'))),dex.chainId);
 assert.equal((await rpc('eth_getBlockByNumber',['0x0',false])).hash,dex.genesisHash);
 const head=await rpc('eth_getBlockByNumber',['latest',false]);assert(head?.number&&head?.hash);
 const tag={blockHash:head.hash,requireCanonical:true};
 const rows=[...expected].sort(([a],[b])=>a.localeCompare(b));
 for(let i=0;i<rows.length;i+=4)await Promise.all(rows.slice(i,i+4).map(async([address,{hash}])=>{
  const code=await rpc('eth_getCode',[address,tag]);assert(code!=='0x');assert.equal(keccak256(code),hash,address);
 }));
 assert.equal((await rpc('eth_getBlockByNumber',[head.number,false])).hash,head.hash);
 console.log(JSON.stringify({schema:'CW235_EXACT_RELEASE_CROSS_RUNTIME_READBACK_V1',at:new Date().toISOString(),
  head:{number:String(BigInt(head.number)),hash:head.hash},dexGraph:dex.graph,dexPackageSha256:dex.packageSha256,dexCore:dex.core,
  componentsManifestSha256:desktop.componentsManifestSha256,componentsDeploymentSha256:desktop.componentDeploymentSha256,
  markets:marketData,inputs,runtimes:rows.map(([address,{hash,areas}])=>({address,hash,areas:[...areas].sort()})),
  runningServiceSelectionInRepository:selection.graph,keeperNativeDistinctOperatorQualified:false,c1NativeQualified:c1.nativeWorkVerified,
  c1StandingOwnerMatchesCandidate:c1.standingOwnerMatchesCandidate,privateOrConnectedFlowsVerified:false,readyToStart:false,
  readOnlyRequests:count,noCredentials:true,noSign:true,noSend:true},null,2));
})().catch(err=>{console.error(err.message);process.exitCode=1;});
