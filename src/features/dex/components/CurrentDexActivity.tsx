import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeftRight, Clock3, Coins, Layers3, ListOrdered, RefreshCw } from 'lucide-react';
import { AppTooltip } from '../../../shared/ui/AppTooltip';
import { resolveBrowserWalletPrivacyState, type SharedWalletSession } from '../../../lib/walletSession';
import { resolveCurrentCheapDexCandidate, type CurrentCheapDexCandidateKey } from '../../../lib/dexV2Deployment';
import PrivacyLockedNotice from '../../../shared/components/PrivacyLockedNotice';
import WalletNeededNotice from '../../../shared/components/WalletNeededNotice';
import { currentDexPendingStorage, readCurrentDexPendingAttempt } from '../../../lib/currentDexPendingAttempt';
import { currentDexDisplayPair, formatDexCandidateTokenAmount, readCurrentDexDisplay, currentDexRecordScope } from '../../../lib/currentDexDisplay';
import { readCurrentDexActivityPage, buildCurrentDexActivityEntries } from '../../../lib/currentDexActivity';
import { CurrentDexActivitySourceError } from '../../../lib/currentDexActivityDiscovery';
import { COTI_TESTNET_NETWORK } from '../../../lib/chainWhisperNetworks';
import { CURRENT_LIMIT_FILL_HISTORY_GRAPHS } from '../../../lib/currentDexLimitFillHistory';
import { formatCurrentDexAveragePrice } from '../../../lib/currentDexPriceImpact';

function averageExecutionPrice(row: ReturnType<typeof buildCurrentDexActivityEntries>[number], candidate: ReturnType<typeof resolveCurrentCheapDexCandidate>, inverted: boolean): string | null {
  if (!row.transactions || !['fast-delivery', 'async-delivery'].includes(row.kind) || !['Delivered', 'Partially filled'].includes(row.status) ||
      row.amountsState !== 'verified' || row.core?.toLowerCase() !== candidate.core.toLowerCase() || !row.inputToken || !row.outputToken || row.movements.length !== 2 ||
      row.transactions.some(tx => ['async-funding', 'async-delivery', 'fast-delivery'].includes(tx.kind) && tx.amountsState !== 'verified')) return null;
  try {
    const input = row.inputToken.toLowerCase(), output = row.outputToken.toLowerCase();
    currentDexDisplayPair(candidate, input, output);
    const [first, second] = readCurrentDexDisplay(candidate).tokens.filter(token => [input, output].includes(token.address.toLowerCase()));
    const [base, quote] = inverted ? [second, first] : [first, second];
    const debit = row.movements.find(m => m.token.toLowerCase() === input), credit = row.movements.find(m => m.token.toLowerCase() === output);
    if (!debit || !credit || debit.paid <= 0n || credit.received <= 0n || credit.paid !== 0n ||
        row.movements.some(m => [m.paid, m.received].some(value => typeof value !== 'bigint' || value < 0n || value >= 1n << 256n))) return null;
    // Grouped paid already excludes the refund. Cross-scale raw atoms before integer division.
    return formatCurrentDexAveragePrice({ baseAmount: (base.address.toLowerCase() === input ? debit.paid : credit.received) * 10n ** BigInt(quote.decimals),
      quoteAmount: (quote.address.toLowerCase() === input ? debit.paid : credit.received) * 10n ** BigInt(base.decimals), baseToken: base.label, quoteToken: quote.label });
  } catch { return null; }
}

export default function CurrentDexActivity({ sharedWalletSession, candidateKey, visible, priceDisplayInverted, onInspect, managementNavigation }: {
  sharedWalletSession?: SharedWalletSession; candidateKey: CurrentCheapDexCandidateKey; visible: boolean;
  priceDisplayInverted: boolean;
  onInspect: (mode: 'swap' | 'activity' | 'positions' | 'liquidity') => void;
  managementNavigation?: ReactNode;
}) {
  const candidate = resolveCurrentCheapDexCandidate(candidateKey);
  const recordScope = currentDexRecordScope(candidate, sharedWalletSession?.walletAddress);
  const privacyReady = sharedWalletSession ? resolveBrowserWalletPrivacyState({ browserWalletAddress: sharedWalletSession.walletAddress,
    sessionOnboardInfo: sharedWalletSession.sessionOnboardInfo ?? {}, walletAesHealthByAddress: sharedWalletSession.walletAesHealthByAddress }).ownerAesReady : false;
  const context = { owner: sharedWalletSession?.walletAddress.toLowerCase(), chain: sharedWalletSession?.chainId,
    provider: sharedWalletSession?.browserProvider, source: sharedWalletSession?.activeSignerSource,
    walletId: sharedWalletSession?.browserWalletId, onboard: sharedWalletSession?.sessionOnboardInfo,
    health: sharedWalletSession?.walletAesHealthByAddress, privacyReady, candidateKey,
    getSender: sharedWalletSession?.actions?.getCurrentDexSubmissionCapability, getQuote: sharedWalletSession?.actions?.getCurrentDexQuoteCapability };
  const scopeRef = useRef(context);
  if ((Object.keys(context) as (keyof typeof context)[]).some(key => scopeRef.current[key] !== context[key])) scopeRef.current = context;
  const scope = scopeRef.current, sessionRef = useRef(sharedWalletSession);
  sessionRef.current = sharedWalletSession;
  const [refresh, setRefresh] = useState(0);
  type Page = Awaited<ReturnType<typeof readCurrentDexActivityPage>>;
  type Data = Page & { deployments: Partial<Record<CurrentCheapDexCandidateKey, Page>>;
    failures: Partial<Record<CurrentCheapDexCandidateKey, string>> };
  type View = { scope: typeof scope; refresh: number; older: number; checkedAt?: number; state: 'loading' | 'empty' | 'error' | 'ready' | 'stale'; data?: Data; message?: string; checked?: number; total?: number; phase?: string; phaseAt?: number };
  const [view, setView] = useState<View | null>(null), [older, setOlder] = useState(0), viewRef = useRef(view);
  const [filter, setFilter] = useState('All');
  const olderButtonRef = useRef<HTMLButtonElement | null>(null), requestedPageRef = useRef(-1);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  viewRef.current = view;
  const connected = Boolean(context.owner && context.chain === Number(candidate.chainId));
  const loadOlder = (explicitRetry = false) => {
    const current = viewRef.current;
    if (!visibleRef.current || !connected || !scope.privacyReady || scopeRef.current !== scope || current?.scope !== scope ||
        current.refresh !== refresh || current.older !== older || !(current.state === 'ready' || explicitRetry && current.state === 'stale') ||
        !current.data || current.data.complete || requestedPageRef.current === older) return;
    requestedPageRef.current = older;
    setOlder(value => value + 1);
  };
  useEffect(() => {
    if (!visible || !connected || !scope.privacyReady) return;
    const onScroll = () => {
      const bounds = olderButtonRef.current?.getBoundingClientRect();
      if (bounds && bounds.bottom > 0 && bounds.top <= window.innerHeight + 160) loadOlder();
    };
    // Only a scroll event loads more; a visible button on mount must not drain history.
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [scope, connected, visible, refresh, older]);
  useEffect(() => {
    const session = sessionRef.current;
    if (!session || !connected || !scope.privacyReady) { setView(null); return; }
    if (!visible) return;
    const retained = viewRef.current?.scope === scope && viewRef.current.refresh === refresh ? viewRef.current : undefined;
    const returning = retained?.older === older && (retained.state === 'ready' || retained.state === 'empty' || retained.state === 'stale');
    if (returning && retained.state === 'stale') return;
    // Brief tab changes reuse this session's page; older pages and explicit Refresh still read the chain.
    if (returning && retained.checkedAt && Date.now() - retained.checkedAt < 30_000) return;
    const previous = returning ? undefined : retained?.data;
    let active = true;
    const assertCurrent = () => { if (!active || scopeRef.current !== scope) throw new Error('Activity wallet or privacy session changed.'); };
    let phase = 'capability', phaseAt = Date.now();
    setView({ scope, refresh, older, checkedAt: retained?.checkedAt, state: 'loading', data: retained?.data, phase, phaseAt });
    void (async () => {
      const keys: CurrentCheapDexCandidateKey[] = [candidateKey];
      const deployments = { ...previous?.deployments }, failures: Data['failures'] = {};
      let head = previous?.head;
      for (const key of keys) {
        const prior = deployments[key];
        if (prior?.complete) continue;
        try {
          const page = await readCurrentDexActivityPage(session, key, assertCurrent, {
            cursor: prior?.nextCursor ?? { transactions: 1, nfts: 1 }, head,
            onProgress: (checked,total,nextPhase = 'receipts') => {
              assertCurrent();
              if (phase !== nextPhase) { phase = nextPhase; phaseAt = Date.now(); }
              setView({scope,refresh,older,checkedAt:retained?.checkedAt,state:'loading',data:retained?.data,checked,total,phase,phaseAt});
            }
          });
          assertCurrent();
          if (head && (page.head.number !== head.number || page.head.hash.toLowerCase() !== head.hash.toLowerCase()))
            throw new Error('History chain head changed. Refresh history.');
          head = page.head;
          const rows = new Map((prior?.rows ?? []).map(row => [row.hash,row]));
          page.rows.forEach(row => rows.set(row.hash,row));
          const fills = new Map((prior?.fills ?? []).map(fill => [`${fill.engine}:${fill.record}`,fill]));
          page.fills?.forEach(fill => fills.set(`${fill.engine}:${fill.record}`,fill));
          deployments[key] = { ...page, rows: [...rows.values()], fills: [...fills.values()],
            unavailable: [...new Set([...(prior?.unavailable ?? []),...page.unavailable])].filter(hash => !rows.has(hash)) };
        } catch (error) {
          assertCurrent();
          if (!(prior && error instanceof CurrentDexActivitySourceError)) delete deployments[key];
          const message = error instanceof Error ? error.message : 'Private activity is unavailable.';
          failures[key] = /missing trie node/i.test(message) ? 'This RPC cannot read the requested state. Activity is unavailable.' : message;
        }
      }
      assertCurrent();
      const pages = keys.flatMap(key => deployments[key] ? [deployments[key]!] : []);
      if (!pages.length) throw new Error(Object.values(failures).join(' ') || 'Private activity is unavailable.');
      const rows = new Map(pages.flatMap(page => page.rows).map(row => [row.hash,row]));
      const fills = new Map(pages.flatMap(page => page.fills ?? []).map(fill => [`${fill.engine}:${fill.record}`,fill]));
      const data: Data = { ...pages[0], head: head!, deployments, failures,
        rows: [...rows.values()].sort((a,b)=>b.blockNumber-a.blockNumber||a.hash.localeCompare(b.hash)), fills: [...fills.values()],
        complete: keys.every(key => deployments[key]?.complete) && !Object.keys(failures).length,
        unavailable: [...new Set(pages.flatMap(page => page.unavailable))].filter(hash => !rows.has(hash)) };
      const stale = Object.keys(failures).length > 0;
      setView({ scope, refresh, older, checkedAt: stale ? retained?.checkedAt : Date.now(), state: stale ? 'stale' : !data.rows.length && !data.fills.length && !data.unavailable.length && data.complete ? 'empty' : 'ready', data });
    })().catch(error => {
      if (active && scopeRef.current === scope) {
        const message = error instanceof Error ? error.message : 'Private activity is unavailable.';
        setView({ scope, refresh, older, state: 'error', phase, phaseAt, message: /missing trie node/i.test(message)
          ? 'This RPC cannot read the requested state. Activity is unavailable.' : message });
      }
    });
    return () => { active = false; };
  }, [scope, connected, candidateKey, visible, refresh, older]);
  let pending: ReturnType<typeof readCurrentDexPendingAttempt> = null, storageError = '';
  if (connected) {
    try {
      const saved = readCurrentDexPendingAttempt(currentDexPendingStorage(recordScope));
      if (saved && saved.owner === context.owner && saved.chainId === candidate.chainId &&
          saved.core === candidate.core.toLowerCase() && saved.graph === `0x${candidate.graph}`) pending = saved;
    } catch (error) { storageError = error instanceof Error ? error.message : 'Saved action cannot be read.'; }
  }
  const currentView = visible && privacyReady && view?.scope === scope ? view : null;
  const data = currentView?.data, display = readCurrentDexDisplay(candidate);
  const inspectMode = pending?.phase.startsWith('limit-') ? 'activity' :
    pending?.phase === 'pool-owner' || pending?.phase === 'pool-transfer' || pending?.phase === 'pool-snapshot' ? 'positions' :
    pending?.phase.startsWith('pool-') ? 'liquidity' : 'swap';
  const group = (action: string) => /swap|quote/i.test(action) ? 'Swaps' : /pool|liquidity|position/i.test(action) ? 'Liquidity' : /limit/i.test(action) ? 'Orders' : 'Funding';
  const entries = data ? buildCurrentDexActivityEntries(data.rows, data.fills) : [];
  const shown = entries.filter(row => filter === 'All' || group(row.action) === filter);
  return <section className="dex-v2-activity-card" aria-label="Trade history"
    data-dex-activity-state={currentView?.state} data-dex-activity-phase={currentView?.phase} data-dex-activity-phase-at={currentView?.phaseAt}>
    {/* CW-185: one top row: the Manage views, the time of the last check and the refresh icon. */}
    <header className="dex-owner-heading dex-owner-list-toolbar"><h2 className="sr-only">{managementNavigation ? 'Manage' : 'History'}</h2>{managementNavigation}
      {currentView?.checkedAt?<span>Last checked {new Date(currentView.checkedAt).toLocaleTimeString()}</span>:null}
      <AppTooltip text="Refresh history"><button type="button" className="dex-v2-swap-check" aria-label="Refresh history" disabled={!connected || !privacyReady || currentView?.state === 'loading'} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={16} aria-hidden="true" /><span className="sr-only">{currentView?.state === 'loading' ? 'Checking…' : 'Refresh history'}</span></button></AppTooltip></header>
    {storageError ? <p role="alert">{storageError}</p> : null}
    {pending ? <aside className="dex-v2-pending-card"><h3>Action needs a status check</h3>
      <p>{pending.phase.replace(/-/g, ' ')} · {pending.verificationBlocked ? 'Verification blocked' : 'Pending or uncertain'}</p>
      {pending.txHash ? <a href={`${COTI_TESTNET_NETWORK.blockExplorerUrl}/tx/${pending.txHash}`} target="_blank" rel="noreferrer">View transaction</a> : null}
      <button type="button" onClick={() => onInspect(inspectMode)}>Open status and recovery</button></aside> : null}
    {!connected ? <WalletNeededNotice message="Connect your wallet to see your activity." onConnect={sharedWalletSession?.actions?.connectBrowserWallet?()=>sharedWalletSession.actions!.connectBrowserWallet(sharedWalletSession.browserWalletId||undefined):undefined} /> : !privacyReady ? <PrivacyLockedNotice message="Your trade results are locked." onUnlock={sharedWalletSession?.actions?.unlockPrivacy ? () => sharedWalletSession.actions!.unlockPrivacy() : undefined} /> :
      currentView?.state === 'loading' ? <p role="status">Checking activity{currentView.total ? `: ${currentView.checked} of ${currentView.total} transactions` : '…'}</p> :
      currentView?.state === 'error' ? <p role="alert">{currentView.message}</p> : currentView?.state === 'empty' ?
        <div className="dex-v2-empty-state"><Clock3 size={28} aria-hidden="true" /><h3>No recorded DEX activity</h3></div> : null}
    {data ? <>
      <nav className="dex-history-toolbar" aria-label="Filter history">
        {['All', 'Swaps', 'Liquidity', 'Orders', 'Funding'].map(label => <button key={label} type="button" aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}
      </nav>
      <div className="dex-history-list">
      {shown.map(row => {
        const category = group(row.action);
        const executionPrice = averageExecutionPrice(row, candidate, priceDisplayInverted);
        const Icon = category === 'Swaps' ? ArrowLeftRight : category === 'Liquidity' ? Layers3 : category === 'Orders' ? ListOrdered : Coins;
        return <details className="dex-history-row" key={row.key}>
          <summary>
            <span className="dex-history-icon"><Icon size={18} aria-hidden="true" /></span>
            <span className="dex-history-description"><strong>{row.action}</strong><time dateTime={new Date(Number(row.timestamp)*1000).toISOString()}>{new Date(Number(row.timestamp)*1000).toLocaleString()}</time></span>
            <span className="dex-history-movements">{row.movements.flatMap(m => {
              const token = display.tokens.find(t => t.address.toLowerCase() === m.token)?.label ?? 'Unknown token';
              return [m.paid > 0n ? <span key={`${m.token}-paid`}>−{formatDexCandidateTokenAmount(candidate,m.token,m.paid)} {token}</span> : null,
                m.received > 0n ? <span key={`${m.token}-received`}>+{formatDexCandidateTokenAmount(candidate,m.token,m.received)} {token}{row.transactions && m.token === row.inputToken ? ' refund' : ''}</span> : null];
            })}</span>
            <span className="dex-owner-status" data-state={/failed|expired|cancel/i.test(row.status) ? 'closed' : /pending|ready|recovery/i.test(row.status) ? 'pending' : 'active'}>{row.status}</span>
          </summary>
          <div className="dex-history-detail">
          {row.operationId !== undefined ? <p>Operation {row.operationId.toString()}</p> : row.positionId !== undefined ? <p>Position NFT {row.positionId.toString()}</p> : null}
          {executionPrice ? <dl><div><dt>Average execution price</dt><dd>{executionPrice}</dd></div></dl> : null}
          {row.movements.map(m => row.kind === 'limit-fill' ? <dl key={m.token}><div><dt>{m.paid>0n?'Sold from order':'Added to proceeds'}</dt>
            <dd>{formatDexCandidateTokenAmount(candidate,m.token,m.paid>0n?m.paid:m.received)} {display.tokens.find(t=>t.address.toLowerCase()===m.token)?.label}</dd></div></dl> : <dl key={m.token}><div><dt>Paid</dt><dd>{formatDexCandidateTokenAmount(candidate,m.token,m.paid)} {display.tokens.find(t=>t.address.toLowerCase()===m.token)?.label}</dd></div>
            <div><dt>{row.transactions && m.token===row.inputToken?'Refunded':'Received'}</dt><dd>{formatDexCandidateTokenAmount(candidate,m.token,m.received)} {display.tokens.find(t=>t.address.toLowerCase()===m.token)?.label}</dd></div></dl>)}
          {row.kind.endsWith('quote') ? <p>Quote only; not a completed trade.</p> : null}
          {row.hash ? <a href={`${COTI_TESTNET_NETWORK.blockExplorerUrl}/tx/${row.hash}`} target="_blank" rel="noreferrer">View transaction</a> : <p>Block {row.blockNumber}</p>}
          {row.transactions ? <details><summary>Transactions</summary>{row.transactions.map(tx=><p key={tx.hash}>{tx.action}: <a href={`${COTI_TESTNET_NETWORK.blockExplorerUrl}/tx/${tx.hash}`} target="_blank" rel="noreferrer">View transaction</a></p>)}</details> : null}
          </div>
        </details>;
      })}
      {!shown.length && entries.length ? <p className="dex-history-empty">No {filter.toLowerCase()} in this page of history.</p> : null}
      </div>
    </> : null}
    {data?.unavailable.map(hash=><p role="alert" key={hash}>Receipt or private amounts unavailable. <a href={`${COTI_TESTNET_NETWORK.blockExplorerUrl}/tx/${hash}`} target="_blank" rel="noreferrer">View transaction</a></p>)}
    {data ? Object.entries(data.failures).map(([,message]) => <p role="alert" key={candidateKey}>History is stale and incomplete. Selected DEX deployment: {message}</p>) : null}
    {data && !data.complete ? <button ref={olderButtonRef} type="button" disabled={currentView?.state === 'loading'} onClick={() => loadOlder(true)}>{currentView?.state === 'stale' ? 'Retry older activity' : 'Load older activity'}</button> : null}
    <details className="dex-owner-footer"><summary>History coverage</summary>{data ? <p>Snapshot block {data.head.number.toString()}. Refresh history for current status.</p> : null}<p>Selected DEX deployment, read from chain after reconnect or on another device. Load older activity for earlier pages. Private amounts come from canonical owner token receipts.
      {candidateKey === 'cheap-history' && data?.failures['cheap-history'] ? ' Selected-deployment Limit fills are unavailable.' :
        data?.limitFillsState==='available'?' Private Limit fills use saved-owner execution records. Fills from before these records were introduced are unavailable.':
          CURRENT_LIMIT_FILL_HISTORY_GRAPHS.includes(candidate.graph)?' Private Limit fills require a verified History read.':' Individual Limit fills are not recorded by this deployment.'}
      {' '}Claims and other owner actions are included. Original Quote-rate reconstruction is unavailable.</p></details>
  </section>;
}
