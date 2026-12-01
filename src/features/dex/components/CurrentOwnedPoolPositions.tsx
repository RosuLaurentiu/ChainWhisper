import { useEffect, useRef, useState, type ReactNode } from 'react';
import { readCurrentDexDisplay } from '../../../lib/currentDexDisplay';
import { resolveBrowserWalletPrivacyState, type SharedWalletSession } from '../../../lib/walletSession';
import { resolveCurrentCheapDexCandidate, type CurrentCheapDexCandidateKey } from '../../../lib/dexV2Deployment';
import PrivacyLockedNotice from '../../../shared/components/PrivacyLockedNotice';
import WalletNeededNotice from '../../../shared/components/WalletNeededNotice';
import { RefreshCw } from 'lucide-react';
import { AppTooltip } from '../../../shared/ui/AppTooltip';

type Capability=Awaited<ReturnType<NonNullable<NonNullable<SharedWalletSession['actions']>['getCurrentDexPoolPositionCapability']>>>;
type Inventory=Awaited<ReturnType<Capability['readOwnedPositions']>>;
export default function CurrentOwnedPoolPositions({session,candidateKey='cheap-history',visible,disabled=false,refreshToken='',selectedId,selectedSummary,onSelect,managementNavigation}: {
  session?:SharedWalletSession;candidateKey?:CurrentCheapDexCandidateKey;visible:boolean;disabled?:boolean;refreshToken?:string;selectedId?:string;
  /** Private amounts of the selected position, from its verified read. Shown only in the row of that position. */
  selectedSummary?:string;managementNavigation?:ReactNode;onSelect:(id:bigint)=>void;
}) {
  const candidate=resolveCurrentCheapDexCandidate(candidateKey),display=readCurrentDexDisplay(candidate);
  // CW-185: the public pair of a position names its row. A position with no pair read keeps its number as the name.
  const pairName=(tokens?:readonly [string,string])=>{const labels=tokens?.map(address=>display.tokens.find(token=>token.address.toLowerCase()===address.toLowerCase())?.label);return labels&&labels.every(Boolean)?labels.join(' / '):null;};
  const privacyReady=session?resolveBrowserWalletPrivacyState({browserWalletAddress:session.walletAddress,
    sessionOnboardInfo:session.sessionOnboardInfo??{},walletAesHealthByAddress:session.walletAesHealthByAddress}).ownerAesReady:false;
  const getPositions=session?.actions?.getCurrentDexPoolPositionCapability;
  const context={owner:session?.walletAddress.toLowerCase(),chain:session?.chainId,provider:session?.browserProvider,candidateKey,graph:candidate.graph,core:candidate.core,
    walletId:session?.browserWalletId,source:session?.activeSignerSource,onboard:session?.sessionOnboardInfo,
    health:session?.walletAesHealthByAddress,getPositions,privacyReady};
  const scopeRef=useRef(context);
  if((Object.keys(context)as(keyof typeof context)[]).some(key=>context[key]!==scopeRef.current[key]))scopeRef.current=context;
  const scope=scopeRef.current,[refresh,setRefresh]=useState(0);
  const [view,setView]=useState<{scope:typeof scope;state:'loading'|'ready'|'error';inventory?:Inventory}|null>(null);
  const connected=Boolean(context.owner&&context.chain===7082400&&context.provider&&getPositions);
  useEffect(()=>{
    if(!visible||!connected||!scope.privacyReady){setView(null);return;}
    let active=true;
    const assertCurrent=()=>{if(!active||scopeRef.current!==scope)throw new Error('Position wallet or privacy session changed.');};
    setView({scope,state:'loading'});
    void(async()=>{
      const capability=await scope.getPositions!(7082400n,{candidate:scope.candidateKey});assertCurrent();
      const inventory=await capability.readOwnedPositions();assertCurrent();setView({scope,state:'ready',inventory});
    })().catch(()=>{if(active&&scopeRef.current===scope)setView({scope,state:'error'});});
    return()=>{active=false;};
  },[scope,visible,connected,refresh,refreshToken]);
  const current=visible&&privacyReady&&view?.scope===scope?view:null;
  return <section className="dex-owner-list" aria-label="Owned liquidity positions" aria-busy={current?.state==='loading'}>
    {/* CW-185: one top row: the Manage views, the count and the refresh icon. */}
    <div className="dex-owner-list-toolbar">{managementNavigation?<h2 className="sr-only">Manage</h2>:null}{managementNavigation}<span>{current?.inventory ? `${current.inventory.positions.length} position${current.inventory.positions.length===1?'':'s'}` : null}</span>
    <AppTooltip text="Refresh positions"><button type="button" className="dex-v2-swap-check" aria-label="Refresh owned liquidity positions" disabled={!connected||!privacyReady||disabled||current?.state==='loading'} onClick={()=>setRefresh(value=>value+1)}><RefreshCw size={16} aria-hidden="true"/><span className="sr-only">{current?.state==='loading'?'Loading…':'Refresh positions'}</span></button></AppTooltip></div>
    {!connected?<WalletNeededNotice message="Connect your wallet to see your positions." onConnect={session?.actions?.connectBrowserWallet?()=>session.actions!.connectBrowserWallet(session.browserWalletId||undefined):undefined}/>:!privacyReady?<PrivacyLockedNotice message="Your positions are locked." disabled={disabled} onUnlock={session?.actions?.unlockPrivacy?()=>session.actions!.unlockPrivacy():undefined}/>:
      current?.state==='loading'?<p role="status">Loading your positions…</p>:current?.state==='error'?<p role="alert">Could not load positions. Refresh to try again.</p>:null}
    <div className="dex-owner-list-items">{current?.inventory?.positions.map(position=>{const selected=selectedId===position.positionId.toString(),pair=pairName(position.poolTokens);return <button type="button" className="dex-owner-item" key={position.positionId.toString()} aria-label={`Open liquidity NFT ${position.positionId}`}
      aria-pressed={selected} disabled={disabled} onClick={()=>onSelect(position.positionId)}><span className="dex-owner-item-title">{pair??`Position #${position.positionId.toString()}`}</span><span className="dex-owner-item-meta">{pair?`Position #${position.positionId.toString()}`:'Liquidity position'}</span>{selected&&selectedSummary?<span className="dex-owner-item-amounts">{selectedSummary}</span>:null}<span className="dex-owner-status" data-state={['pending','active','paused','pending','closed'][Number(position.status)]}>{['None','Active','Paused','Needs privacy activation','Closed'][Number(position.status)]}</span></button>;})}</div>
    {current?.inventory&&!current.inventory.complete?<p role="alert">Position discovery is incomplete: the network did not answer every read. Select Refresh to try again, or find a position by ID.</p>:
      current?.inventory?.positions.length===0?<p className="dex-owner-empty">No liquidity positions. Add liquidity to create your first position.</p>:null}
  </section>;
}
