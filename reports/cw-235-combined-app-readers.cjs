'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {Module}=require('node:module');
const {createHash}=require('node:crypto');
const esbuild=require('esbuild');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function main(){
  const local=JSON.parse(fs.readFileSync('.tmp/cw235-desktop/CW235_BUILD_IDENTITY.json','utf8'));
  const {loadEnv}=await import('vite');
  const env={...loadEnv('coti-testnet-candidate',process.cwd(),'VITE_'),MODE:'coti-testnet-candidate',
    VITE_CW235_DESKTOP:'cw-235',VITE_LOW_RPC_TRIAL:local.dex.graph};
  const source=[
    "export {STAGED_SHARED_HISTORY_DEX_CANDIDATE as selected} from './src/lib/selectedCurrentDexCandidate';",
    "export {OTC_V2_DEPLOYMENT_CATALOG as catalog} from './src/lib/otcV2DeploymentCatalog';",
    "export {CHAT_REACTIONS_V1_DEPLOYMENT_CONFIG as chat} from './src/lib/chatReactionsV1Deployment';",
    "export {createDexV2ReadCapability,readPreparedDexMarketRegistry} from './src/lib/dexV2Chain';",
    "export {bindTradeHistoryV2ReadCapability,attestTradeHistoryV2Deployments} from './src/lib/tradeHistoryV2Chain';",
    "export {bindChatReactionsV1ReadCapability,attestChatReactionsV1Deployment} from './src/lib/chatReactionsV1Chain';",
  ].join('\n');
  const {outputFiles}=esbuild.buildSync({absWorkingDir:process.cwd(),
    stdin:{contents:source,sourcefile:'cw235-combined-app-reader.ts',resolveDir:process.cwd()},
    bundle:true,format:'cjs',platform:'node',packages:'external',write:false,define:{'import.meta.env':JSON.stringify(env)}});
  const filename=path.resolve('cw235-combined-app-reader.cjs');
  const compiled=new Module(filename,module);
  compiled.filename=filename;
  compiled.paths=Module._nodeModulePaths(process.cwd());
  compiled._compile(outputFiles[0].text,filename);
  const api=compiled.exports;
  assert.deepEqual(api.selected,local.dex);
  assert.equal(api.catalog.status,'active');
  assert.equal(api.chat.status,'active');
  const allowed=new Set(['eth_chainId','eth_blockNumber','eth_getBlockByNumber','eth_getCode','eth_getStorageAt','eth_call']);
  const cache=new Map();
  const start=Date.now();
  let requests=0;
  async function raw(method,params=[]){
    assert(allowed.has(method)&&++requests<=400&&Date.now()-start<85000,'CW-235 read bounds');
    const r=await fetch('https://testnet.coti.io/rpc',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:requests,method,params}),signal:AbortSignal.timeout(6000)});
    assert.equal(r.status,200,'CW-235 public RPC HTTP status');
    const j=await r.json();assert(!j.error&&Object.hasOwn(j,'result'),'CW-235 public RPC '+method+' refused');
    return j.result;
  }
  async function request({method,params=[]}){
    if(method==='eth_blockNumber'||method==='eth_getBlockByNumber'&&params[0]==='latest')return raw(method,params);
    const key=JSON.stringify([method,params]);
    if(!cache.has(key))cache.set(key,raw(method,params));
    return cache.get(key);
  }
  const provider={request},chainId=BigInt(local.dex.chainId),assertCurrent=()=>assert(Date.now()-start<85000);
  const head=await raw('eth_getBlockByNumber',['latest',false]);
  const dex=await api.readPreparedDexMarketRegistry({capability:api.createDexV2ReadCapability({provider,chainId,assertCurrent}),
    blockNumber:BigInt(head.number),blockHash:head.hash});
  assert.equal(dex.graph,local.dex.graph);
  assert.equal(dex.core,local.dex.core);
  assert.equal(dex.markets.length,6);
  assert.equal(dex.tokens.length,4);
  assert.equal(dex.readyToSign,false);
  const p2pCapability=await api.bindTradeHistoryV2ReadCapability({provider,expectedChainId:chainId,assertCurrent});
  const manifests=Object.values(api.catalog.preparedP2p.deployments).map(row=>row.manifest);
  const p2p=await api.attestTradeHistoryV2Deployments({capability:p2pCapability,manifests,finalityLagBlocks:api.catalog.finalityLagBlocks});
  for(const manifest of manifests){
    const row=p2p.find(item=>item.protocol===manifest.protocol);
    const expected=local.p2p.components.find(item=>item.protocol===manifest.protocol);
    assert.deepEqual([row.contractAddress,row.runtimeBytecodeHash],[expected.address,expected.runtimeBytecodeHash]);
  }
  assert.equal(p2p.find(row=>row.protocol==='direct-v2').directSupersededRefund,true);
  const chatCapability=await api.bindChatReactionsV1ReadCapability({provider,expectedChainId:chainId,assertCurrent});
  const chat=await api.attestChatReactionsV1Deployment({capability:chatCapability,manifest:api.chat.manifest,
    policy:{safeHeadLagBlocks:api.chat.finalityLagBlocks}});
  assert.equal(chat.contractAddress.toLowerCase(),local.chat.chatReactionsV1.address,'App Reactions address');
  assert.equal(chat.directChatV2.contractAddress.toLowerCase(),local.chat.directChatV2.address,'App Direct Chat address');
  assert.equal(chat.groupChatV2.contractAddress.toLowerCase(),local.chat.groupChatV2.address,'App Group Chat address');
  const reopened=await raw('eth_getBlockByNumber',[head.number,false]);
  assert.equal(reopened.hash,head.hash);
  console.log(JSON.stringify({releaseSha256:local.releaseSha256,appReaderBundleSha256:sha(outputFiles[0].text),
    dex:{block:String(BigInt(head.number)),hash:head.hash,markets:dex.markets.length,registryRevision:String(dex.registryRevision),readyToSign:false},
    p2p:p2p.map(row=>({protocol:row.protocol,address:row.contractAddress,runtimeHash:row.runtimeBytecodeHash,
    block:row.attestationBlock,directSupersededRefund:row.directSupersededRefund??false})),
    chat:{contractAddress:chat.contractAddress,block:chat.attestationBlock,reactionsBindExactDirectAndGroup:true},requests,readOnly:true}));
}
main().catch(error=>{console.error(String(error.message).split('\n')[0]);process.exitCode=1;});
