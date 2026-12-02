async page => {
  const origin = new URL(page.url()).origin;
  const context = page.context();
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const config = await page.evaluate(async () => (await fetch('/__config')).json());
  const requireEntry = async (target, entry) => {
    await target.waitForFunction(() => document.querySelector('#root')?.childElementCount > 0, undefined, {timeout: 12000});
    const observed = await target.locator('script[type="module"]').first().getAttribute('src');
    if (observed !== entry) throw Error('App entry differs');
  };
  await page.goto(origin);
  await requireEntry(page, config.old.entry);
  const before = await page.evaluate(async config => {
    const api = await import('/__journal.mjs');
    const owner = '0x' + '1'.repeat(40);
    const scope = (selected, wallet = owner) => ({chainId: config.chainId, graph: '0x' + selected.graph, owner: wallet});
    const oldScope = scope(config.old);
    const attempt = {version: 1, ...oldScope, core: config.old.core, phase: 'pool-owner',
      callHash: '0x' + '2'.repeat(64), nonce: 31, txHash: null};
    const oldStorage = api.currentDexPendingStorage(oldScope);
    api.reserveCurrentDexPendingAttempt(oldStorage, attempt);
    api.recordCurrentDexPendingHash(oldStorage, attempt, '0x' + '3'.repeat(64));
    const oldKey = api.currentDexScopedRecordKey(api.CURRENT_DEX_PENDING_ATTEMPT_KEY, oldScope);
    const oldBytes = localStorage.getItem(oldKey);
    if (!oldBytes || JSON.parse(oldBytes).txHash !== '0x' + '3'.repeat(64)) throw Error('Original DEX record missing');
    const lock = `${config.chainId}:${owner}`;
    const row = {id: '11111111-2222-4333-8444-555555555555', ownerKey: `${lock}:book:${config.old.book}`,
      activeOwner: lock, createdAt: 1796210000000, revision: 1, sealed: 'synthetic-only-recovery-envelope'};
    const store = api.createIndexedDbLinkTradeV2CreationStore();
    await store.claim(row);
    store.close();
    return {owner, oldKey, oldBytes, row};
  }, config);
  const switchStatus = await page.evaluate(async () => (await fetch('/__switch', {method: 'POST'})).status);
  if (switchStatus !== 200) throw Error('Local release switch failed');
  await page.reload();
  await requireEntry(page, config.next.entry);
  const after = await page.evaluate(async ({config, before}) => {
    const api = await import('/__journal.mjs');
    const {oldKey, oldBytes, owner, row} = before;
    const err = text => {throw Error(text);};
    const scope = (selected, wallet = owner) => ({chainId: config.chainId, graph: '0x' + selected.graph, owner: wallet});
    const nextScope = scope(config.next);
    const nextStorage = api.currentDexPendingStorage(nextScope);
    if (api.readCurrentDexPendingAttempt(nextStorage)) err('New DEX scope read a predecessor action');
    if (localStorage.getItem(oldKey) !== oldBytes) err('Original DEX bytes changed');
    const original = api.readCurrentDexPendingAttempt(api.currentDexPendingStorage(scope(config.old)));
    if (!original || original.core !== config.old.core || original.txHash !== JSON.parse(oldBytes).txHash) err('Original DEX binding changed');
    if (api.readCurrentDexPendingAttempt(api.currentDexPendingStorage(scope(config.old, '0x' + '9'.repeat(40))))) err('Other wallet read DEX record');
    const wrongChain = api.currentDexPendingStorage({...scope(config.old), chainId: '1'});
    if (api.readCurrentDexPendingAttempt(wrongChain)) err('Other chain read DEX record');
    const nextAttempt = {...original, ...nextScope, core: config.next.core, nonce: 32, txHash: null};
    api.reserveCurrentDexPendingAttempt(nextStorage, nextAttempt);
    api.recordCurrentDexPendingHash(nextStorage, nextAttempt, '0x' + '4'.repeat(64));
    const nextKey = api.currentDexScopedRecordKey(api.CURRENT_DEX_PENDING_ATTEMPT_KEY, nextScope);
    if (localStorage.getItem(oldKey) !== oldBytes || nextKey === oldKey) err('New DEX action overwrote original');
    const store = api.createIndexedDbLinkTradeV2CreationStore();
    if (JSON.stringify(await store.active(row.activeOwner)) !== JSON.stringify(row)) err('Original P2P lock changed');
    const nextOwnerKey = `${row.activeOwner}:book:${config.next.book}`;
    if (await store.latest(nextOwnerKey)) err('New P2P escrow read a predecessor row');
    let blocked = false;
    try { await store.claim({...row, id: '22222222-3333-4444-8555-666666666666', ownerKey: nextOwnerKey}); }
    catch (error) { blocked = /already pending/.test(error.message); }
    if (!blocked || JSON.stringify(await store.read(row.id)) !== JSON.stringify(row)) err('P2P allowed duplicate pending action');
    const newLock = `${config.chainId}:0x${'8'.repeat(40)}`;
    const nextRow = {...row, id: '33333333-4444-4555-8666-777777777777', activeOwner: newLock,
      ownerKey: `${newLock}:book:${config.next.book}`, sealed: 'synthetic-only-candidate-envelope'};
    await store.claim(nextRow);
    store.close();
    return {nextKey, nextBytes: localStorage.getItem(nextKey), nextRow};
  }, {config, before});
  const second = await context.newPage();
  try {
    await second.goto(origin);
    await requireEntry(second, config.next.entry);
    const reloaded = await second.evaluate(async ({before, after}) => {
      const {createIndexedDbLinkTradeV2CreationStore} = await import('/__journal.mjs');
      const db = createIndexedDbLinkTradeV2CreationStore();
      const active = await db.active(before.row.activeOwner);
      db.close();
      return localStorage.getItem(before.oldKey) === before.oldBytes && localStorage.getItem(after.nextKey) === after.nextBytes &&
        JSON.stringify(active) === JSON.stringify(before.row) && typeof window.ethereum === 'undefined';
    }, {before, after});
    if (!reloaded) throw Error('Second tab continuity failed');
  } finally { await second.close(); }
  for (const [command, selected] of [['/__rollback', 'old'], ['/__switch', 'next']]) {
    const status = await page.evaluate(async command => (await fetch(command, {method: 'POST'})).status, command);
    if (status !== 200) throw Error('Local restore or reinstall failed');
    await page.reload();
    await requireEntry(page, config[selected].entry);
    const kept = await page.evaluate(async ({before, after, config, selected}) => {
      const api = await import('/__journal.mjs');
      const db = api.createIndexedDbLinkTradeV2CreationStore();
      const originalRow = await db.active(before.row.activeOwner);
      const candidateRow = await db.active(after.nextRow.activeOwner);
      db.close();
      const scope = {chainId: config.chainId, graph: '0x' + config[selected].graph, owner: before.owner};
      const selectedAttempt = api.readCurrentDexPendingAttempt(api.currentDexPendingStorage(scope));
      const selectedBytes = selected === 'old' ? before.oldBytes : after.nextBytes;
      const candidateAsset = await fetch(config.next.entry);
      if (!candidateAsset.ok) return false;
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await candidateAsset.arrayBuffer()));
      const assetSha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
      return localStorage.getItem(before.oldKey) === before.oldBytes && localStorage.getItem(after.nextKey) === after.nextBytes &&
        JSON.stringify(selectedAttempt) === selectedBytes && JSON.stringify(originalRow) === JSON.stringify(before.row) &&
        JSON.stringify(candidateRow) === JSON.stringify(after.nextRow) && assetSha256 === config.next.entrySha256;
    }, {before, after, config, selected});
    if (!kept) throw Error('Restore or reinstall changed a pending record or candidate asset');
  }
  return {oldCommit: config.oldCommit, candidateCommit: config.candidateCommit, releaseSha256: config.releaseSha256,
    oldEntry: config.old.entry, candidateEntry: config.next.entry, sourceHashes: config.sourceHashes,
    sameOriginReloadVerified: true, dexExactBytesPreserved: true, dexWalletChainAndReleaseScopesVerified: true,
    p2pExactIndexedDbRowPreserved: true, p2pDuplicateOperationBlocked: true, secondTabVerified: true,
    rollbackAndReinstallVerified: true, bothDexPendingRecordsPreserved: true, bothP2pPendingRecordsPreserved: true,
    candidateEntryStillServedDuringRollback: true,
    syntheticOnly: true, connectedWalletVerified: false};
}
