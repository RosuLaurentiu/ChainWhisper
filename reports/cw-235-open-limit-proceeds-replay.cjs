'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {Module,createRequire}=require('node:module');
const {createHash}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const sha=value=>createHash('sha256').update(value).digest('hex');
const app=path.resolve(__dirname,'..');
const markerSha='10309e936d1d7369b873361bc2c771977eee25d1e4e03b8c5a1c2e471f868303';
const selectedRelease='5360f63cfeefc2569e970174fcf778c7b4ace28585e4d627f48c12065a0ee07a';
const admittedRun='dfcd02643c2e902c3a41845a5b1149150d099662cfffe1da9c4f45559422f315';
const nativeSource='18d991c6c32c9879de99120f4a588f8f07a5b55ddbffbc98d87ccf0513f28192';
const modelSource='388e91f7c1567741ceeb653463a28bd0f893136fe25d25787a0be03defcec22b';
const credentialSha='2ad70c5112b2f8e88a07ebd41e0ddaa43e90aeb39a947ae1c5ab68323446df38';

function loadAppVerifier() {
  const name=path.join(app,'cw224-open-limit-proceeds-replay.cjs');
  const source=[
    "export { decodeCurrentLimitRecovery, encodeCurrentLimitRecovery, readCurrentLimitRecovery, verifyCurrentLimitRecoveryLogs } from './src/lib/currentDexLimitRecovery';",
    "export { verifyCurrentDexCanonicalInclusion } from './src/lib/currentDexCanonicalInclusion';",
    "export { decryptPrivateUint256Output } from './src/lib/privateUint256';",
  ].join('\n');
  const {outputFiles}=require(path.join(app,'node_modules/esbuild')).buildSync({
    absWorkingDir:app,stdin:{contents:source,resolveDir:app,sourcefile:path.basename(name)},bundle:true,
    format:'cjs',platform:'node',packages:'external',write:false,define:{'import.meta.env':'{}'},
  });
  const result=new Module(name,module);
  result.filename=name;
  result.paths=Module._nodeModulePaths(app);
  result._compile(outputFiles[0].text,name);
  return {api:result.exports,sha256:sha(outputFiles[0].text)};
}

async function main(root) {
  assert(root&&path.isAbsolute(root));
  const validation=path.join(root,'ChainWhisper Contracts V2/validation');
  const run=path.join(root,'tmp/cw233-open-limit-recovery-1');
  const read=file=>fs.readFileSync(file);
  const marker=read(path.join(app,'.tmp/cw235-limit-recovery-release/desktop-a/CW235_BUILD_IDENTITY.json'));
  assert.equal(sha(marker),markerSha);
  const release=JSON.parse(marker), candidate=release.dex;
  assert.equal(release.releaseSha256,selectedRelease);
  assert.equal(release.releaseAdmission,false);
  const sourceDir=path.join(validation,'reports/cw-222-cw233-occupied-limit');
  assert.equal(sha(read(path.join(sourceDir,'cw-233-open-limit-recovery-native.cjs'))),nativeSource);
  assert.equal(sha(read(path.join(sourceDir,'cw-233-open-limit-recovery-state.cjs'))),modelSource);
  const {intent}=JSON.parse(read(path.join(run,'manifest.json')));
  assert.equal(sha(JSON.stringify(intent)),admittedRun);
  const {scope}=intent;
  assert.deepEqual([scope.source,scope.state,scope.graph,scope.core,scope.chainId,scope.genesis],
    [nativeSource,modelSource,candidate.graph,candidate.core,candidate.chainId,candidate.genesisHash]);
  const market=candidate.pairs.find(item=>item.marketId===scope.market);
  assert.deepEqual(market.tokens,scope.tokens);
  const [inventory,proceeds]=scope.tokens;
  assert.notEqual(inventory,proceeds);
  const journal=read(path.join(run,'journal.jsonl'));
  const all=journal.toString().trimEnd().split('\n').map(JSON.parse);
  const rows=all.filter(row=>row.kind==='verified');
  assert(all.every(row=>row.manifest===admittedRun)&&all.length===rows.length*4);
  assert.deepEqual(rows.map(row=>row.action),['user-grant','user-create','owner-grant','owner-create','match','user-proceeds','user-claim-open',
    'user-close','user-claim0','user-claim1','owner-close','owner-claim0','owner-claim1']);
  assert(rows.every(row=>row.success));
  assert.equal(rows[4].privateFillVerified,true);
  assert(rows[5].positionOpen&&rows[6].positionOpen&&rows[6].privatePayout==='300');
  const terminal=JSON.parse(read(path.join(run,'terminal.json')));
  assert(terminal.openProceedsVerified&&terminal.exactAccounting&&terminal.positionExits&&terminal.noPending&&terminal.verified===13);
  assert.deepEqual(terminal.protectedBobPositions,[44,45,46,47,48]);

  const requireValidation=createRequire(path.join(validation,'package.json'));
  const {Interface,JsonRpcProvider,keccak256,toQuantity}=requireValidation('ethers');
  const {ROLES,COTI_TESTNET_POLICY}=requireValidation('./candidates/concentrated-creation-fit-2026-09-20/testnet-four-product-preflight.cjs');
  const credsPath=requireValidation.resolve('./candidates/c1-shared-integration-2026-10-05/native-fixture/credentials.cjs');
  const observation=requireValidation('./candidates/shared-core-markets-2026-10-07/funding-v2/token-observation.cjs');
  const owner=scope.actors.user.toLowerCase(), positionId=BigInt(intent.positions.user);
  assert.equal(owner,ROLES.user.toLowerCase());
  assert.equal(scope.actors.owner.toLowerCase(),ROLES.owner.toLowerCase());
  assert.equal(COTI_TESTNET_POLICY.endpoint,'https://testnet.coti.io/rpc');
  const [,nft,nftHash]=candidate.companions.find(([name])=>name==='ChainWhisperDexPositionNFT');
  const tokenAbi=new Interface([
    'function balanceOf(address) view returns ((uint256 ciphertextHigh,uint256 ciphertextLow))',
    'function allowance(address,address) view returns (((uint256 ciphertextHigh,uint256 ciphertextLow) ciphertext,(uint256 ciphertextHigh,uint256 ciphertextLow) ownerCiphertext,(uint256 ciphertextHigh,uint256 ciphertextLow) spenderCiphertext))',
  ]);
  const nftAbi=new Interface(['function ownerOf(uint256) view returns (address)']);
  const tag=at=>({blockHash:at.hash,requireCanonical:true});
  const stop=Date.now()+65000;
  let requests=0,last=0;
  const allowed=new Set(['eth_chainId','eth_getBlockByNumber','eth_getCode','eth_call','eth_getStorageAt','eth_getTransactionByHash','eth_getTransactionReceipt']);
  async function rpc(method,params) {
    const id=++requests;
    assert(allowed.has(method)&&id<=130&&Date.now()<stop);
    if(last)await delay(Math.max(0,160-(Date.now()-last)));
    last=Date.now();
    const res=await fetch(COTI_TESTNET_POLICY.endpoint,{method:'POST',redirect:'error',headers:{'content-type':'application/json'},
      signal:AbortSignal.timeout(9000),body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
    const body=await res.json();
    assert(res.ok&&id===body.id&&!body.error&&body.result!=null,method+' HTTP '+res.status+' RPC '+(body.error?.code??''));
    return body.result;
  }
  async function block(number) {
    const row=await rpc('eth_getBlockByNumber',[number,false]);
    return {number:BigInt(row.number),hash:row.hash};
  }
  const call=async(to,abi,name,args,at)=>abi.decodeFunctionResult(name,await rpc('eth_call',[
    {from:owner,to,data:abi.encodeFunctionData(name,args)},tag(at)]))[0];
  const sourceSha256=sha(read(__filename));
  const guard=()=>{
    assert.equal(sha(read(__filename)),sourceSha256);
    assert.equal(sha(read(credsPath)),credentialSha);
  };
  guard();
  const provider=new JsonRpcProvider(COTI_TESTNET_POLICY.endpoint,Number(candidate.chainId),{staticNetwork:true});
  try {
    const roles=Object.fromEntries(Object.entries(ROLES).map(([role,address])=>[role,{address}]));
    const {userKeys}=require(credsPath).loadCredentials({provider,roles,assertAuthorized:guard});
    const {api,sha256:appVerifierSha256}=loadAppVerifier();
    const decrypt=value=>api.decryptPrivateUint256Output({address:owner,getUserOnboardInfo:()=>({aesKey:userKeys.user})},value);
    const wallet=async at=>{
      const result=[];
      for(const token of scope.tokens){
        const value=await call(token,tokenAbi,'balanceOf',[owner],at);
        const allowance=await call(token,tokenAbi,'allowance',[owner,candidate.core],at);
        result.push({balance:BigInt(await observation.balance({token,account:owner,user:value,key:userKeys.user,tag:tag(at),rpc})),
          allowance:BigInt(observation.allowance(allowance,userKeys.user))});
      }
      return result;
    };
    const tokensAt=async (at,address=owner)=>[...(await api.readCurrentLimitRecovery({candidate,owner:address,guard,rpc,at})).pendingTokens].sort();
    const start=await block(toQuantity(BigInt(rows[5].block.number)-1n));
    for (const [address,hash] of [[nft,nftHash],...candidate.tokens.filter(([address])=>scope.tokens.includes(address))])
      assert.equal(keccak256(await rpc('eth_getCode',[address,tag(start)])),hash);
    assert.equal((await call(nft,nftAbi,'ownerOf',[positionId],start)).toLowerCase(),owner);
    assert.deepEqual(await tokensAt(start),[]);
    let previous=await wallet(start);
    const receipts=[];
    for (const [index,row] of rows.slice(5,7).entries()) {
      const action=index===0?{kind:'queue',positionId,closing:false}:{kind:'claim',token:proceeds};
      const tx=await rpc('eth_getTransactionByHash',[row.hash]), receipt=await rpc('eth_getTransactionReceipt',[row.hash]);
      const at={number:BigInt(row.block.number),hash:row.block.hash};
      assert.equal(tx.hash,row.hash);
      assert.equal(tx.from.toLowerCase(),owner);
      assert.equal(tx.to.toLowerCase(),candidate.core);
      assert.equal(BigInt(tx.value),0n);
      assert.equal(BigInt(tx.chainId),BigInt(candidate.chainId));
      assert.equal(tx.input,api.encodeCurrentLimitRecovery(candidate,action));
      assert.deepEqual(api.decodeCurrentLimitRecovery(candidate,tx.input),action);
      assert.equal(receipt.blockHash,at.hash);
      assert.equal(BigInt(receipt.blockNumber),at.number);
      assert.equal(receipt.status,'0x1');
      assert.equal(String(BigInt(receipt.gasUsed)),row.gasUsed);
      assert.equal(String(BigInt(receipt.effectiveGasPrice)*BigInt(receipt.gasUsed)),row.feeWei);
      const logs=receipt.logs.map(log=>({address:log.address,data:log.data,topics:log.topics,index:Number(BigInt(log.logIndex)),
        transactionHash:log.transactionHash,blockNumber:Number(BigInt(log.blockNumber)),blockHash:log.blockHash,removed:log.removed}));
      await api.verifyCurrentDexCanonicalInclusion({rpc,assertCurrent:guard},
        {hash:tx.hash,chainId:BigInt(tx.chainId),from:tx.from,to:tx.to,value:BigInt(tx.value),data:tx.input,
          nonce:Number(BigInt(tx.nonce)),gasLimit:BigInt(tx.gas),blockNumber:Number(BigInt(tx.blockNumber)),blockHash:tx.blockHash},
        {hash:receipt.transactionHash,status:1,from:receipt.from,to:receipt.to,blockNumber:Number(at.number),blockHash:at.hash,logs});
      const payout=api.verifyCurrentLimitRecoveryLogs({candidate,owner,nft,action,logs,decrypt});
      assert.equal(payout,index===0?null:300n);
      const pending=await tokensAt(at);
      assert.deepEqual(pending,(index===0?[inventory,proceeds]:[inventory]).sort());
      assert.equal((await call(nft,nftAbi,'ownerOf',[positionId],at)).toLowerCase(),owner);
      const observed=await wallet(at);
      assert.deepEqual(observed,previous.map((token,asset)=>({...token,balance:token.balance+(index===1&&asset===1?300n:0n)})));
      previous=observed;
      receipts.push({action:row.action,hash:row.hash,block:row.block,gasUsed:row.gasUsed,feeWei:row.feeWei,
        payout:payout===null?null:String(payout),pendingTokens:pending,nftRemainedOwned:true});
    }
    const last=await block('latest');
    for (const address of Object.values(scope.actors)) assert.deepEqual(await tokensAt(last,address),[]);
    console.log(JSON.stringify({kind:'CW235_OPEN_LIMIT_PROCEEDS_APP_READBACK_V1',appReleaseSha256:selectedRelease,
      graph:candidate.graph,chainId:candidate.chainId,genesisHash:candidate.genesisHash,core:candidate.core,
      market:scope.market,tokens:scope.tokens,owner,positionId:String(positionId),nativeManifestSha256:admittedRun,
      nativeRunnerSha256:nativeSource,modelSha256:modelSource,journalSha256:sha(journal),sourceSha256,appVerifierSha256,
      receipts,allNativeReceipts:rows.length,exactPrivateBalanceDeltasVerified:true,allowancesUnchanged:true,
      ownerNftRetainedThroughProceedsClaim:true,proceedsOnlyQueueVerified:true,unspentInventoryRecoveredOnClose:true,
      protectedBobPositions:terminal.protectedBobPositions,latest:{number:String(last.number),hash:last.hash},noPendingLimitClaims:true,
      requests,connectedDesktop:false,transactionSigned:false,transactionSent:false,releaseAdmission:false}));
  } finally {provider.destroy();}
}
main(...process.argv.slice(2)).catch(error=>{console.error(String(error.message).split('\n')[0]);process.exitCode=1;});