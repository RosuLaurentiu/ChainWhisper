'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {createRequire, Module} = require('node:module');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const same = (left,right) => left.toLowerCase()===right.toLowerCase();
const app = process.cwd();
const [root,build,run] = process.argv.slice(2);
assert(root && build && run && path.isAbsolute(root) && path.isAbsolute(run) && process.argv.length===5);
const validation = path.join(root,'ChainWhisper Contracts V2/validation');
const req = createRequire(path.join(validation,'package.json'));
const {Interface,JsonRpcProvider,ZeroAddress,keccak256,toQuantity}=req('ethers');
const {ROLES,COTI_TESTNET_POLICY}=req('./candidates/concentrated-creation-fit-2026-09-20/testnet-four-product-preflight.cjs');
const credentials=req.resolve('./candidates/c1-shared-integration-2026-10-05/native-fixture/credentials.cjs');
const actor=ROLES.user;
const read=(file,digest)=>{
  const bytes=fs.readFileSync(file);
  assert.equal(sha(bytes),digest,path.basename(file));
  return bytes;
};
const markerSha='26e3b7418ff3b308206ead47042909ada3d21aa13bdd2735348e76ae92d87281';
const marker=JSON.parse(read(path.join(build,'CW235_BUILD_IDENTITY.json'),markerSha));
const candidate=marker.dex;
const manifestSha='bdd25c1181666686bce3cfd308bd3948d0dbd16fe23fa5f49629d295e951d1a5';
const manifest=JSON.parse(read(path.join(run,'manifest.json'),manifestSha));
const terminalSha='383f5af124861ca97e7bc37afef1792e57f272ada12dbf5c92490c2f915199e0';
const terminal=JSON.parse(read(path.join(run,'terminal.json'),terminalSha));
const journalSha='9591e1eaed7a41b31bdbea87d727e2366f88202b249300ccddffaa66ef456262';
const journal=read(path.join(run,'journal.jsonl'),journalSha).toString('utf8').trimEnd().split('\n').map(JSON.parse);
assert(marker.releaseAdmission===false&&candidate.graph===manifest.graph&&same(candidate.core,manifest.core)&&candidate.marketId===manifest.market&&
  same(actor,manifest.actor)&&terminal.graph===manifest.graph&&terminal.manifest===manifestSha&&terminal.allClaimsVerified&&terminal.noPending);
const rows=journal.filter(row=>row.kind==='verified');
assert(rows.length===14&&journal.length===56&&journal.every(row=>row.manifest===manifestSha)&&rows.every(row=>row.success));
assert.deepEqual(rows.slice(-6).map(row=>row.step),[['close',0],['close',1],['claim',1,1],['claim',0,0],['claim',1,0],['claim',0,1]]);
const flags=[[3,null],[3,3],[3,1],[2,1],[2,0],[0,0]];
const abiFile=path.join(validation,'candidates/cw-233-dex-audit-build-2/snapshot/contracts/dex/ChainWhisperDexCore.sol/ChainWhisperDexCore.json');
const abi=new Interface(JSON.parse(read(abiFile,'1ddaf57b4b119e233f310dc26b49a167a844107d3d380fbeeb4565f0efadd10b')).abi);

function loadAppReader() {
  const filename=path.join(app,'cw235-pool-app-verifier.cjs');
  const contents=[
    "export { readCurrentClosedPoolRecovery, decodeCurrentPoolNftTransfer, assertCurrentPoolEscrowCloseInputs } from './src/lib/currentDexPoolPosition';",
    "export { verifyCurrentDexCanonicalInclusion } from './src/lib/currentDexCanonicalInclusion';",
    "export { currentDexOwnerTransferAbi } from './src/lib/currentDexOwnerTokenProof';",
    "export { decryptPrivateUint256Output } from './src/lib/privateUint256';",
  ].join('\n');
  const reqApp=createRequire(path.join(app,'package.json'));
  const {outputFiles}=reqApp('esbuild').buildSync({absWorkingDir:app,stdin:{contents,resolveDir:app},bundle:true,
    format:'cjs',platform:'node',packages:'external',write:false,define:{'import.meta.env':JSON.stringify({
      VITE_LOW_RPC_TRIAL:candidate.graph,VITE_CW235_DESKTOP:'cw-235'})}});
  const module=new Module(filename);
  module.filename=filename;
  module.paths=Module._nodeModulePaths(app);
  module._compile(outputFiles[0].text,filename);
  return {api:module.exports,proofSha256:sha(outputFiles[0].text)};
}

const methods=new Set(['eth_chainId','eth_getBlockByNumber','eth_getCode','eth_call','eth_getStorageAt',
  'eth_getTransactionByHash','eth_getTransactionReceipt','eth_getTransactionCount']);
const end=Date.now()+65000;
let reads=0;
async function rpc(method,params=[]) {
  assert(methods.has(method)&&++reads<=110&&Date.now()<end,'App Pool replay read limit');
  const response=await fetch(COTI_TESTNET_POLICY.endpoint,{method:'POST',redirect:'error',headers:{'content-type':'application/json'},
    signal:AbortSignal.timeout(9000),body:JSON.stringify({jsonrpc:'2.0',id:reads,method,params})});
  assert.equal(response.status,200,'Pool replay RPC stop');
  const data=await response.json();
  assert(data.id===reads&&!data.error&&data.result!=null,method+' RPC '+(data.error?.code??''));
  return data.result;
}
const sourceSha256=sha(fs.readFileSync(__filename));
const guard=()=>{
  assert.equal(sha(fs.readFileSync(__filename)),sourceSha256);
  assert.equal(sha(fs.readFileSync(credentials)),'2ad70c5112b2f8e88a07ebd41e0ddaa43e90aeb39a947ae1c5ab68323446df38');
};

async function main() {
  const {api,proofSha256}=loadAppReader();
  const [,,runtime]=candidate.runtimes.find(row=>row[0]==='ChainWhisperDexCore');
  const [,nft,nftRuntime]=candidate.companions.find(row=>row[0]==='ChainWhisperDexPositionNFT');
  const core=candidate.core;
  assert.equal(COTI_TESTNET_POLICY.endpoint,'https://testnet.coti.io/rpc');
  assert.equal(BigInt(await rpc('eth_chainId')),BigInt(candidate.chainId));
  assert.equal((await rpc('eth_getBlockByNumber',['0x0',false])).hash,candidate.genesisHash);
  const pin=blockHash=>({blockHash,requireCanonical:true});
  const latest=await rpc('eth_getBlockByNumber',['latest',false]);
  const head=await rpc('eth_getBlockByNumber',[toQuantity(BigInt(latest.number)-2n),false]);
  assert(BigInt(head.number)>=BigInt(terminal.head.number));
  assert.equal(keccak256(await rpc('eth_getCode',[core,pin(head.hash)])),runtime);
  assert.equal(keccak256(await rpc('eth_getCode',[nft,pin(head.hash)])),nftRuntime);
  const visible=(id,hash)=>api.readCurrentClosedPoolRecovery({graph:candidate.graph,core,owner:actor,
    marketId:manifest.market,positionId:BigInt(id),blockHash:hash,guard,rpc});
  const provider=new JsonRpcProvider(COTI_TESTNET_POLICY.endpoint,Number(candidate.chainId),{staticNetwork:true});
  try {
    await guard();
    const roles=Object.fromEntries(Object.entries(ROLES).map(([role,address])=>[role,{address}]));
    const {userKeys}=require(credentials).loadCredentials({provider,roles,assertAuthorized:guard});
    const privacy={getUserOnboardInfo:()=>({aesKey:userKeys.user})};
    const evidence=[];
    const transferTopic=api.currentDexOwnerTransferAbi.getEvent('Transfer').topicHash;
    for (const [index,row] of rows.slice(-6).entries()) {
      const tx=await rpc('eth_getTransactionByHash',[row.hash]);
      const raw=await rpc('eth_getTransactionReceipt',[row.hash]);
      const [action,pool,token]=row.step;
      const id=BigInt(manifest.positions[pool]);
      assert(same(tx.to,core)&&same(tx.from,actor)&&BigInt(tx.value)===0n&&keccak256(tx.input)===row.inputHash&&
        raw.status==='0x1'&&raw.blockHash===row.mined.hash&&BigInt(raw.blockNumber)===BigInt(row.mined.number));
      const decoded=abi.decodeFunctionData('managePoolPosition',tx.input);
      assert(decoded[0]===id&&decoded[2]===BigInt(action==='close'?13:14+token));
      const logs=raw.logs.map(log=>({address:log.address,data:log.data,topics:log.topics,index:Number(BigInt(log.logIndex)),
        transactionHash:log.transactionHash,blockNumber:Number(BigInt(log.blockNumber)),blockHash:log.blockHash,removed:log.removed}));
      await api.verifyCurrentDexCanonicalInclusion({rpc,assertCurrent:guard},{hash:tx.hash,chainId:BigInt(tx.chainId),from:tx.from,to:tx.to,
        value:BigInt(tx.value),data:tx.input,nonce:Number(BigInt(tx.nonce)),gasLimit:BigInt(tx.gas),blockNumber:row.mined.number,blockHash:tx.blockHash},
      {hash:raw.transactionHash,status:1,from:raw.from,to:raw.to,blockNumber:row.mined.number,blockHash:raw.blockHash,logs});
      const transfers=logs.filter(log=>log.topics[0]===transferTopic);
      if(action==='close') {
        api.assertCurrentPoolEscrowCloseInputs(decoded[3]);
        api.decodeCurrentPoolNftTransfer(logs,nft,actor,ZeroAddress,id);
        assert.equal(transfers.length,0);
      } else {
        assert.equal(decoded[3],'0x');
        assert.equal(transfers.length,1);
        const [log]=transfers;
        assert(same(log.address,manifest.tokens[token]));
        const {from,to,receiverValue}=api.currentDexOwnerTransferAbi.parseLog(log).args;
        assert(same(from,core)&&same(to,actor)&&api.decryptPrivateUint256Output(privacy,receiverValue)===1000000n);
      }
      const checked=[];
      for (const [i,mask] of flags[index].entries()) {
        if(mask===null){checked.push(null);continue;}
        const observed=await visible(manifest.positions[i],raw.blockHash);
        assert.deepEqual(observed,[Boolean(mask&1),Boolean(mask&2)]);
        checked.push(observed);
      }
      evidence.push({step:row.step,hash:row.hash,block:row.mined,claimFlags:checked});
    }
    for (const id of manifest.positions) assert.deepEqual(await visible(id,head.hash),[false,false]);
    assert.equal(await rpc('eth_getTransactionCount',[actor,'pending']),await rpc('eth_getTransactionCount',[actor,'latest']));
    assert.equal((await rpc('eth_getBlockByNumber',[head.number,false])).hash,head.hash);
    console.log(JSON.stringify({graph:candidate.graph,releaseSha256:marker.releaseSha256,markerSha,manifestSha,terminalSha,journalSha,
      sourceSha256,proofSha256,evidence,canonicalBlock:{number:String(BigInt(head.number)),hash:head.hash},
      exactNativeClaimsVerified:4,bothNftsBurnedBeforeAnyClaim:true,allClaimsCleared:true,noPending:true,reads,
      readOnly:true,connectedBrowserVerified:false,releaseAdmission:false},null,2));
  } finally {provider.destroy();}
}

main().catch(error=>{console.error(error.message);process.exitCode=1;});
