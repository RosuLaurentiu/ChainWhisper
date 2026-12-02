'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process'),{createHash}=require('node:crypto');
const {Interface,keccak256}=require('@coti-io/coti-ethers');
const sha=raw=>createHash('sha256').update(raw).digest('hex');
const bindingPath='src/lib/currentP2PBinding.json';
const frozen=execFileSync('git',['show','f24640fa06935d6d3f53cf3285da0b3323e434c6:'+bindingPath]);
assert.equal(sha(frozen),'4fc33ba5c4377ff0a790fd67692456469424c109da92102391579383720a5f6a');
assert.equal(sha(fs.readFileSync(bindingPath)),sha(frozen));
const binding=JSON.parse(frozen),selected=binding.repairQualification.targets;
assert.equal(binding.repairQualification.appState,'active');
assert.equal(new Set(selected.map(row=>row.protocol)).size,5);
const current=binding.components.map(row=>({name:row.contract,protocol:row.protocol??null,
 address:row.address,runtime:row.runtimeBytecodeHash,scope:'current'}));
const retired=binding.retainedFinancialGraphs.flatMap(graph=>graph.deployments)
 .concat(binding.retainedBooks.map(row=>({...row,protocol:'private-v2'})),binding.retainedLinks.map(row=>({...row,protocol:'link-v2'})))
 .map(row=>({name:row.protocol,protocol:row.protocol,address:row.contractAddress,runtime:row.runtimeBytecodeHash,scope:'recovery'}));
const all=[...current,...retired];
assert.equal(new Set(all.map(row=>row.address)).size,all.length);
const graph='5045070b8faad2caab781e2981ad3300b7d916016b7a1d354fe59b12a1d1c239';
const root='https://chainwhisper.app';
async function asset(url){
 const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(15000)});
 assert.equal(r.status,200,url);
 const raw=Buffer.from(await r.arrayBuffer());
 assert(raw.length<=5*1024*1024);
 return raw;
}
async function hosted(){
 const query='?verify='+Date.now();
 const [html,manifestBytes]=await Promise.all([asset(root+'/'+query),asset(root+'/BUILD_MANIFEST.json'+query)]);
 const manifest=JSON.parse(manifestBytes);
 assert.equal(manifest.schema,'CHECKED_BETA_APP_STATIC_TREE_V1');
 assert.equal(manifest.graph,graph);assert.equal(sha(html),manifest.indexSha256);
 const rootModule=html.toString().match(/<script[^>]+type="module"[^>]+src="\/(assets\/index-[\w-]+\.js)"/)?.[1];
 assert(rootModule,'missing root App module');
 const seen=new Set(),pending=[rootModule],scopes=[],checkedFiles={};
 const isModule=/^(?:index|App|P2PTradingPage|currentP2PBinding)-[\w-]+\.js$/;
 while(pending.length){
  const name=pending.shift();
  if(seen.has(name))continue;
  assert(seen.size<18,'hosted module bound');
  seen.add(name);
  const bytes=await asset(root+'/'+name);
  assert.equal(sha(bytes),manifest.files[name],name);
  checkedFiles[name]=sha(bytes);
  const text=bytes.toString();
  const matches=all.filter(row=>text.includes(row.address)).map(row=>row.address);
  if(matches.length)scopes.push({name,matchedAddresses:matches});
  for(const [,file]of text.matchAll(/["']\.\/([\w-]+\.js)["']/g))if(isModule.test(file))pending.push('assets/'+file);
 }
 const matches=new Set(scopes.flatMap(row=>row.matchedAddresses));
 assert(all.every(row=>matches.has(row.address)),'one or more P2P deployments missing from the live module path');
 return {origin:root,graph,indexSha256:manifest.indexSha256,sourceBindingSha256:sha(frozen),checkedFiles,scopes,
  currentTargets:current.length,recoveryTargets:retired.length};
}
let calls=0;
const methods=new Set(['eth_chainId','eth_getBlockByNumber','eth_getCode','eth_getBalance','eth_call','eth_estimateGas']);
const liabilityRead=process.argv[2]==='liabilities';
async function read(method,params=[]){
 assert(methods.has(method)&&++calls<=(liabilityRead?88:45));
 if(liabilityRead&&calls>1)await new Promise(resolve=>setTimeout(resolve,140));
 const r=await fetch('https://testnet.coti.io/rpc',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({jsonrpc:'2.0',id:calls,method,params}),redirect:'error',signal:AbortSignal.timeout(15000)});
 assert.equal(r.status,200,'COTI public RPC stop');
 const body=await r.json();assert(!body.error&&'result'in body,'COTI JSON-RPC stop '+String(body.error?.code));
 return body.result;
}
async function chain(){
 assert.equal(String(BigInt(await read('eth_chainId'))),binding.chainId);
 assert.equal((await read('eth_getBlockByNumber',['0x0',false])).hash,binding.genesisHash);
 const latest=await read('eth_getBlockByNumber',['latest',false]);
 const head=await read('eth_getBlockByNumber',['0x'+(BigInt(latest.number)-2n).toString(16),false]);
 const pin={blockHash:head.hash,requireCanonical:true};
 const outcomes=[],contract=new Interface(['function contractVersion() view returns(string)',
  'function getOpenOrderIds(uint256,uint256) view returns(uint256[],uint256)',
  'function getOpenTradeIds(uint256,uint256) view returns(uint256[],uint256)']);
 const view=async(address,name,args=[])=>{
  const result=await read('eth_call',[{to:address,data:contract.encodeFunctionData(name,args)},pin]);
  const values=contract.decodeFunctionResult(name,result);
  assert.equal(contract.encodeFunctionResult(name,values),result);
  return values;
 };
 const versions={'standard-v2':'ChainWhisperStandardOTCEscrowV2','private-v2':'ChainWhisperPrivateOTCEscrowV2',
  'direct-v2':'ChainWhisperDirectOTCEscrowV2','link-v2':'ChainWhisperLinkOTCEscrowV2','counter-v2':'ChainWhisperCounterOTCEscrowV2'};
 for(const row of all){
  const runtime=await read('eth_getCode',[row.address,pin]);
  assert.match(runtime,/^0x(?:[a-f0-9]{2})+$/);
  assert.equal(keccak256(runtime),row.runtime,row.address);
  const result={...row,runtimeBytes:(runtime.length-2)/2};
  if(row.protocol){
   const [version]=await view(row.address,'contractVersion');
   assert.equal(version,versions[row.protocol]);
   result.version=version;
  }
  if(row.scope==='current'&&(row.protocol==='private-v2'||row.protocol==='standard-v2')){
   const [ids,next]=await view(row.address,row.protocol==='private-v2'?'getOpenOrderIds':'getOpenTradeIds',[0,100]);
   assert(ids.length<=100&&ids.every(id=>id>0n)&&new Set(ids).size===ids.length);
   result.firstPublicOpenPage={returned:ids.length,nextOffset:String(next)};
  }
  outcomes.push(result);
 }
 assert.equal((await read('eth_getBlockByNumber',[head.number,false])).hash,head.hash);
 return {chainId:binding.chainId,genesisHash:binding.genesisHash,head:{number:String(BigInt(head.number)),hash:head.hash},outcomes,calls,noSend:true};
}
async function locks(){
 assert.equal(String(BigInt(await read('eth_chainId'))),binding.chainId);
 assert.equal((await read('eth_getBlockByNumber',['0x0',false])).hash,binding.genesisHash);
 const latest=await read('eth_getBlockByNumber',['latest',false]);
 const head=await read('eth_getBlockByNumber',['0x'+(BigInt(latest.number)-2n).toString(16),false]);
 const pin={blockHash:head.hash,requireCanonical:true};
 const book=current.find(row=>row.protocol==='private-v2');
 assert.equal(keccak256(await read('eth_getCode',[book.address,pin])),book.runtime);
 const appAbi=fs.readFileSync('src/lib/privateBookV2Actions.ts','utf8');
 const viewAbi=appAbi.match(/"(function getOrderView[^"]+)"/)[1];
 const abi=new Interface(['function getOpenOrderIds(uint256,uint256) view returns(uint256[],uint256)',
  'function reclaimExpiredOrder(uint256)',viewAbi]);
 const view=async(name,args)=>{
  const raw=await read('eth_call',[{to:book.address,data:abi.encodeFunctionData(name,args)},pin]);
  const values=abi.decodeFunctionResult(name,raw);
  assert.equal(abi.encodeFunctionResult(name,values),raw);
  return values;
 };
 const [ids,next]=await view('getOpenOrderIds',[0,20]);
 assert(ids.length<=20&&ids.every(id=>id>0n)&&new Set(ids).size===ids.length);
 const statuses=['none','open','filled','cancelled','expired','replaced'];
 const offers=[];
 for(const id of ids){
  const [detail]=await view('getOrderView',[id]);
  assert(statuses[Number(detail.effectiveStatus)]&&detail.effectiveStatus!==0n);
  const {offerLocked,expiresAt}=detail.order;
  assert.equal(typeof offerLocked,'boolean');
  const effectiveStatus=statuses[Number(detail.effectiveStatus)];
  const reclaim=offerLocked&&effectiveStatus==='expired';
  const recoveryGas=reclaim?String(BigInt(await read('eth_estimateGas',[{to:book.address,from:detail.order.maker,
   data:abi.encodeFunctionData('reclaimExpiredOrder',[id])},pin]))):null;
  offers.push({orderId:String(id),effectiveStatus,offerLocked,expiresAt:String(expiresAt),
   recoveryAction:offerLocked&&effectiveStatus==='open'?'cancelOrder':reclaim?'reclaimExpiredOrder':null,recoveryGas});
 }
 assert.equal((await read('eth_getBlockByNumber',[head.number,false])).hash,head.hash);
 return {chainId:binding.chainId,head:{number:String(BigInt(head.number)),hash:head.hash},book:book.address,
  runtimeHash:book.runtime,nextOffset:String(next),offers,noSend:true};
}
async function liabilities(){
 const liabilityViews = {
   'standard-v2': ['standardTradeV2Actions', 'getTradeView', ['none', 'open', 'filled', 'cancelled', 'expired', 'replaced']],
   'private-v2': ['privateBookV2Actions', 'getOrderView', ['none', 'open', 'filled', 'cancelled', 'expired', 'replaced']],
   'direct-v2': ['directTradeV2Actions', 'getTradeView', ['none', 'open', 'accepted', 'cancelled', 'declined', 'expired', 'superseded', 'replaced']],
   'link-v2': ['linkTradeV2Abi', 'getOrderView', ['none', 'open', 'cancelled', 'expired']],
   'counter-v2': ['counterTradeV2Abi', 'getCounter', ['none', 'open', 'accepted', 'cancelled', 'declined', 'expired', 'invalidated']],
 };
 const viewAbis = {};
 for (const [protocol, [file, name]] of Object.entries(liabilityViews)) {
   const match = fs.readFileSync('src/lib/' + file + '.ts', 'utf8').match(new RegExp("[\"'](function " + name + "\\([^\"']+)[\"']"));
   assert(match, 'Missing shipped view ABI ' + protocol);
   viewAbis[protocol] = new Interface([match[1]]);
 }
 assert.equal(String(BigInt(await read('eth_chainId'))),binding.chainId);
 assert.equal((await read('eth_getBlockByNumber',['0x0',false])).hash,binding.genesisHash);
 const latest=await read('eth_getBlockByNumber',['latest',false]);
 const head=await read('eth_getBlockByNumber',['0x'+(BigInt(latest.number)-2n).toString(16),false]);
 const pin={blockHash:head.hash,requireCanonical:true};
 const escrows=all.filter(row=>row.protocol);
 const ids={'standard-v2':'nextTradeId','direct-v2':'nextTradeId','private-v2':'nextOrderId',
  'link-v2':'nextOrderId','counter-v2':'nextProposalId'};
 const counters=new Interface([...new Set(Object.values(ids))].map(name=>'function '+name+'() view returns(uint256)'));
 const expiry=new Interface(['function reclaimExpiredOrder(uint256)']);
 const results=[];
 let escrowOrderCount=0;
 const view=async(iface,name,address,args=[])=>{
  const raw=await read('eth_call',[{to:address,data:iface.encodeFunctionData(name,args)},pin]);
  const decoded=iface.decodeFunctionResult(name,raw);
  assert.equal(iface.encodeFunctionResult(name,decoded).toLowerCase(),raw.toLowerCase(),name+' result shape');
  return decoded;
 };
 for(const {protocol,address,runtime,scope} of escrows){
  assert.equal(keccak256(await read('eth_getCode',[address,pin])),runtime,address+' runtime');
  const nativeBalanceWei=String(BigInt(await read('eth_getBalance',[address,pin])));
  const [next]=await view(counters,ids[protocol],address);
  assert(next>=1n&&next<=25n&&escrowOrderCount+Number(next-1n)<=42,'Escrow allocation inventory bound');
  const [,name,statuses]=liabilityViews[protocol];
  const orders=[];
  for(let id=1n;id<next;id++){
   const decoded=await view(viewAbis[protocol],name,address,[id]);
   const value=decoded[0], row=protocol==='counter-v2'?value:value.order??value.trade;
   const stored=statuses[Number(row.status)];
   const effective=statuses[Number(protocol==='counter-v2'?decoded.effectiveStatus:value.effectiveStatus)];
   assert(stored&&stored!=='none'&&effective&&effective!=='none'&&BigInt(row.maker)!==0n,'Escrow record identity');
   const mayHoldOffer=protocol==='link-v2'?stored==='open'&&(row.privatePair||value.publicRemaining>0n):row.offerLocked;
   assert.equal(typeof mayHoldOffer,'boolean');
   const order={id:String(id),stored,effective,mayHoldOffer};
   if(protocol==='private-v2'&&scope==='current'&&id===1n&&mayHoldOffer&&stored==='open'&&effective==='expired'){
    const estimated=await read('eth_estimateGas',[{from:row.maker,to:address,data:expiry.encodeFunctionData('reclaimExpiredOrder',[id])},pin]);
    order.unsignedMakerReclaimGas=String(BigInt(estimated));
    assert(BigInt(estimated)>0n,'Build 13 maker reclaim estimate');
   }
   orders.push(order);
   escrowOrderCount++;
  }
  results.push({protocol,address,runtime,scope,next:String(next),nativeBalanceWei,orders});
 }
 assert.equal((await read('eth_getBlockByNumber',[head.number,false])).hash,head.hash);
 return {chainId:binding.chainId,graph,block:{number:String(BigInt(head.number)),hash:head.hash},escrowOrderCount,
  escrows:results,reads:calls,walletSession:false,transactionSent:false};
}

const run={hosted,chain,locks,liabilities}[process.argv[2]];
assert(typeof run==='function');
run().then(data=>console.log(JSON.stringify(data,null,2))).catch(error=>{console.error(error.message);process.exitCode=1;});
