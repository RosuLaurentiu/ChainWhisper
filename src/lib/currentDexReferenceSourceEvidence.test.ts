import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CURRENT_DEX_REFERENCE_SOURCE_LAYOUT as layout, CW233_DEX_REFERENCE_SOURCE_IDENTITY as cw233Identity,
 PACKED_DEX_REFERENCE_SOURCE_IDENTITY as packedIdentity } from './currentDexReferenceSourceLayout';

// These checks read the exact compiled candidates in ChainWhisper Contracts V2.
// The App repository alone does not contain them, so `npm run test:ci` excludes this file. `npm test` runs it.
const candidates=join(process.env.CHAINWHISPER_CONTRACTS_VALIDATION??'../ChainWhisper Contracts V2/validation','candidates');
const sha=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
const sourcePath='contracts/dex/ChainWhisperDexPoolReference.sol';
type StorageField={label:string;slot:string;offset:number;type:string};
type StorageLayout={storage:StorageField[];types:Record<string,{value?:string;members?:StorageField[];numberOfBytes:string}>};

function expectSlots(l:StorageLayout){
 const field=l.storage.find(x=>x.label==='_marketState')!;
 const pool=l.types[l.types[field.type].value!].members!.find(x=>x.label==='_pool')!,members=l.types[pool.type].members!;
 expect(field.slot).toBe(layout.marketSlot);expect(pool.slot).toBe(layout.poolSlot);
 const positions=members.find(x=>x.label==='positions')!;
 expect(positions.slot).toBe(layout.positionsSlot);expect(members.find(x=>x.label==='sharedAnchorId')!.slot).toBe(layout.anchorsSlot);
 for(const [definition,fields] of [[layout.poolFields,members],[layout.anchorFields,l.types[l.types[positions.type].value!].members!]] as const){
  for(const [name,expected] of Object.entries(definition)){
   const actual=fields.find(x=>x.label===name)!;
   expect({slot:actual.slot,offset:actual.offset,bytes:Number(l.types[actual.type].numberOfBytes)}).toEqual({slot:expected.slot,offset:expected.offset,bytes:expected.bytes});
  }
 }
}

describe('unchanged current-source price verification: compiled candidate evidence',()=>{
 it.each([
  ['packed-rate-input-2026-11-03/reference-fix-build-1',layout],
  // Build 13 (graph 5045070b, CW-120) replaced the gap candidate build (decision-034).
  ['c1-band-sizing-2026-11-21/convergence-build-13',packedIdentity]
 ] as const)('uses the exact pinned %s layout and artifact identities',(build,identity)=>{
  const root=join(candidates,build),bytes=readFileSync(join(root,'snapshot/build-info/graph.json')),info=JSON.parse(bytes.toString());
  expect(sha(bytes)).toBe(identity.buildInfoSha256);
  const manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8')),entry=manifest.graph.find((x:{path:string})=>x.path.endsWith('/ChainWhisperDexCore.json'));
  expect(sha(readFileSync(join(root,'snapshot',entry.path)))).toBe(identity.coreArtifactSha256);
  const source=info.input.sources[sourcePath].content.replace(/\r\n/g,'\n');
  expect(sha(source)).toBe('9d6bd11c9a4afd72b511a0ff2832affc8b39658848329dadcecf4addc797e62f');
  expectSlots(info.output.contracts['contracts/dex/ChainWhisperDexCore.sol'].ChainWhisperDexCore.storageLayout);
 });
 it('uses the pinned CW-233 Build 2 Core layout and reference source',()=>{
  const root=join(candidates,'cw-233-dex-audit-build-2');
  const manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'));
  expect(manifest.graphSha256).toBe(cw233Identity.graph);
  const core=manifest.graph.find((x:{path:string})=>x.path.endsWith('/ChainWhisperDexCore.json'));
  expect(core.sha256).toBe(cw233Identity.coreArtifactSha256);
  expect(sha(readFileSync(join(root,'snapshot',core.path)))).toBe(cw233Identity.coreArtifactSha256);
  const storage=readFileSync(join(root,'storage-layout.json'));
  expect(sha(storage)).toBe(cw233Identity.storageLayoutSha256);
  expectSlots(JSON.parse(storage.toString()).ChainWhisperDexCore);
  const {sources}=JSON.parse(readFileSync(join(root,'core-request.json'),'utf8'));
  expect(sha(sources[sourcePath].content.replace(/\r\n/g,'\n'))).toBe(cw233Identity.referenceSourceSha256);
 });
});
