import { AbiCoder, Interface, getAddress, keccak256, toBeHex } from '@coti-io/coti-ethers';
import { resolveCurrentCheapDexCandidate, type CurrentCheapDexCandidateKey } from '../../lib/dexV2Deployment';
import { createDexV2ReadCapability, readCurrentSharedPoolDexGraph } from '../../lib/dexV2Chain';
import { currentPoolPositionAbi as abi, currentPoolNftAbi as nftAbi, currentPoolActionId, currentPoolOwnerGasCap, encodeCurrentPoolExit,
  assertCurrentPoolEscrowCloseInputs, checkCurrentPoolPositionValues, currentPoolClaimActions, decodeCurrentPoolNftTransfer, readCurrentClosedPoolRecovery, usesClosedPoolRecoveryLayout, type CurrentPoolOwnerAction } from '../../lib/currentDexPoolPosition';
import { decryptPrivateUint256Output, encryptPrivateUint128Input, encryptPrivateUint256Input } from '../../lib/privateUint256';
import { issueOwnerCotiMetaMaskCapability, type IssueOwnerCotiMetaMaskCapabilityArgs } from './ownerCotiMetaMaskCapability';
import { resolvePreparedDexScope } from '../../lib/currentDexPreparedScope';
import { createPreparedOwnerPoolSnapshotReader, checkPreparedPoolSnapshotOnlyChange,
  type PreparedPoolSnapshotProducer, type PreparedPoolSelectedState } from '../../lib/currentDexPreparedPoolSnapshot';
import { checkPreparedPoolManagementTransition, checkPreparedPoolManagementSnapshot, checkPreparedPoolOwnershipTransition,
  type PreparedPoolManagementExpectation } from '../../lib/currentDexPreparedPoolManagement';
import { packPoolInputPair, usesPackedPoolInputs } from '../../lib/currentDexPoolFunding';
import { POOL_EXIT_PREVIEW_ABI, encodePoolExitPreview, encodePreviewedPoolWithdrawal, computePoolExitPreviewContext,
  decodePoolExitPreviewEvent, checkPoolExitPreviewValues, type PoolExitPreviewAmounts } from '../../lib/currentDexPoolExitPreview';
import { readCurrentDexOwnedPositionIds } from '../../lib/currentDexOwnedPositions';
import { verifyCurrentDexCanonicalInclusion } from '../../lib/currentDexCanonicalInclusion';
import { CurrentPoolProofMismatch, isCurrentDexPrunedState, requireCurrentPoolProof } from '../../lib/currentDexPoolProofError';
import { usesTransactionScopedPoolSnapshots } from '../../lib/currentDexSnapshotAdmission';

type IssueArgs = Omit<IssueOwnerCotiMetaMaskCapabilityArgs<unknown>, 'bindCapability' | 'capabilityLabel' | 'requirePrivacy'> & Readonly<{ candidate?: CurrentCheapDexCandidateKey }>;

const zeroAddress = '0x0000000000000000000000000000000000000000';
const snapshotEvents = new Interface(['event PoolSnapshotRefreshed(uint256 indexed positionId,bytes32 context,(uint256 ciphertextHigh,uint256 ciphertextLow)[10] userValues)']);
const preparedSessions = new WeakMap<object, object>();
const verifiedPlainSnapshots = new WeakMap<object, object>();
const verifiedRecoveryResults = new WeakMap<object, object>();
export const assertVerifiedCurrentPoolRecoveryResult = (value: object, signer: object) => {
  if (verifiedRecoveryResults.get(value) !== signer) throw new Error('Pool recovery result was not verified in this owner session.');
};
type RecoveryClaim = Readonly<{positionId: bigint; expectedContext: string; tokenIndex: 0 | 1}>;
type EscrowClose = Readonly<{positionId: bigint; expectedContext: string; data: string}>;
const verifiedSupersededSnapshots = new WeakMap<object, object>();
export const assertVerifiedCurrentPoolSnapshot = (value: object, signer: object) => {
  if (verifiedPlainSnapshots.get(value) !== signer) throw new Error('Snapshot was not verified in this owner wallet session.');
};
export const assertVerifiedSupersededPoolSnapshot = (value: object, signer: object) => {
  if (verifiedSupersededSnapshots.get(value) !== signer) throw new Error('Superseded snapshot was not verified in this owner wallet session.');
};
type PreparedReader = ReturnType<typeof createPreparedOwnerPoolSnapshotReader>;
type ManagedClose = Readonly<{ owner: string; transactionHash: string;
  proof: NonNullable<Awaited<ReturnType<PreparedReader['canonical']>>>;
  state: PreparedPoolSelectedState; wallets: Awaited<ReturnType<PreparedReader['wallets']>>;
  expected: PreparedPoolManagementExpectation }>;
// Keep private verification only in the selected signer session. A new issuer in
// that same session must be able to finish the separate paid snapshot.
const preparedCloses = new WeakMap<object, Map<bigint, ManagedClose>>();
// The App issues a new capability per action; keep only the verified snapshot identity across issuers.
const completedSnapshotSources = new WeakMap<object, Map<string, string>>();
type ExitPreview = Readonly<{ graph: string; owner: string; transactionHash: string; data: string; context: string;
  proof: ManagedClose['proof']; state: PreparedPoolSelectedState; wallets: ManagedClose['wallets'];
  fraction: readonly [bigint, bigint]; amounts: PoolExitPreviewAmounts }>;
const exitPreviews = new WeakMap<object, Map<string, ExitPreview>>();
export const assertCurrentPoolPositionPrepared = (value: unknown, signer: object) => {
  if (!value || typeof value !== 'object' || preparedSessions.get(value) !== signer) throw new Error('Position action was not prepared in this owner wallet session.');
};
const same = (a: string | null, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
// CW-140.04: last checked burn history of each owner's position NFTs, for this page session.
const ownedBurnHistory = new Map<string, Readonly<{ toBlock: number; hash: string; burned: readonly bigint[] }>>();
export const resetOwnedPositionBurnHistory = () => ownedBurnHistory.clear();
const uint = (v: bigint, bits: number, positive = false) => {
  if (typeof v !== 'bigint' || v < (positive ? 1n : 0n) || v >= 1n << BigInt(bits)) throw new Error('Invalid position action amount.');
};
const transfer = new Interface(['event Transfer(address indexed from,address indexed to,(uint256 ciphertextHigh,uint256 ciphertextLow) senderValue,(uint256 ciphertextHigh,uint256 ciphertextLow) receiverValue)']);
export const issueCurrentDexPoolPositionCapability = ({candidate: candidateKey = 'cheap-history', ...args}: IssueArgs) => issueOwnerCotiMetaMaskCapability({
  ...args, capabilityLabel: 'current Pool position owner', requirePrivacy: true,
  bindCapability: async ({ assertCurrent, assertSnapshotCurrent, readProvider, signer, chainId, ownerAddress }) => {
    const candidate = resolveCurrentCheapDexCandidate(candidateKey), nft = candidate.companions.find(([role]) => role === 'ChainWhisperDexPositionNFT')![1];
    const packed = usesPackedPoolInputs(candidate);
    const poolTokens = [...candidate.tokens].sort(([a],[b]) => BigInt(a) < BigInt(b) ? -1 : 1);
    const guard = async () => { await assertCurrent(); assertSnapshotCurrent();
      if (!signer.getUserOnboardInfo()?.aesKey?.trim()) throw new Error('Unlock owner privacy before reading or managing this position.'); };
    const capability = createDexV2ReadCapability({ chainId, assertCurrent, qualificationScope: readProvider,
      provider: { request: ({ method, params }) => readProvider.send(method, params ?? []) } });
    const checkGraph = async (block: {number: bigint;hash:string}) => {
      await guard();
      const graph = await readCurrentSharedPoolDexGraph({ capability, candidate: candidateKey, blockNumber:block.number,blockHash:block.hash });
      await guard();
      if (chainId !== BigInt(candidate.chainId) || graph.chainId !== chainId || graph.graph !== candidate.graph ||
          graph.packageSha256 !== candidate.packageSha256 || !same(graph.core,candidate.core) || graph.genesisHash !== candidate.genesisHash ||
          graph.block.number !== block.number || !same(graph.block.hash,block.hash)) throw new Error('Current position candidate changed.');
    };
    const head = async () => {
      await guard();
      const raw = await readProvider.send('eth_getBlockByNumber',['latest',false]);
      if (!raw || !/^0x[0-9a-fA-F]{64}$/.test(raw.hash)) throw new Error('Current position block is unavailable.');
      const block = Object.freeze({number:BigInt(raw.number),hash:raw.hash as string});
      await checkGraph(block); return block;
    };
    const call = async (host: Interface, to: string, method: string, values: unknown[], block: {hash:string}) => {
      await guard();
      const raw = await readProvider.send('eth_call',[{from:ownerAddress,to,data:host.encodeFunctionData(method,values)},
        {blockHash:block.hash,requireCanonical:true}]);
      await guard();
      const decoded = host.decodeFunctionResult(method,raw);
      if (host.encodeFunctionResult(method,decoded).toLowerCase() !== String(raw).toLowerCase()) throw new Error('Non-canonical position response.');
      return decoded;
    };
    const publicState = async (id:bigint, block:{number:bigint;hash:string}, closed = false) => {
      uint(id,256,true); if (id < 8n) throw new Error('Select a liquidity claim NFT, not a Pool anchor.');
      const state = (await call(abi,candidate.core,'poolPublicState',[id],block))[0];
      if (state.status < 1n || state.status > 4n || state.sourceId !== 0n || state.bucket0Id !== 0n || state.bucket1Id !== 0n ||
          state.positionRevision === 0n || state.ownershipRevision === 0n || state.lifecycleRevision === 0n || state.termsRevision !== 1n ||
          !/^0x[0-9a-fA-F]{64}$/.test(state.context) || BigInt(state.context) === 0n) throw new Error('Position is not a current shared-Pool claim.');
      if (!closed || state.status !== 4n) {
        const owner = (await call(nftAbi,nft,'ownerOf',[id],block))[0];
        if (!same(owner,ownerAddress)) throw new Error('The connected wallet does not own this position NFT.');
      }
      return Object.freeze({status:state.status as bigint,context:state.context as string,positionRevision:state.positionRevision as bigint,
        ownershipRevision:state.ownershipRevision as bigint,lifecycleRevision:state.lifecycleRevision as bigint});
    };
    const preparedScope = resolvePreparedDexScope(candidate);
    const isPrepared = !!preparedScope;
    const exitCandidate = true;
    const preparedReaders = new Map<string, ReturnType<typeof createPreparedOwnerPoolSnapshotReader>>();
    const preparedProducers = new Map<bigint, PreparedPoolSnapshotProducer>();
    const snapshotSourceKey = (id: bigint) => `${chainId}:${ownerAddress.toLowerCase()}:${candidate.graph}:${candidate.packageSha256}:${candidate.core.toLowerCase()}:${id}`;
    const identical = (a: unknown, b: unknown) => JSON.stringify(a, (_, v) => typeof v === 'bigint' ? v.toString() : v) ===
      JSON.stringify(b, (_, v) => typeof v === 'bigint' ? v.toString() : v);
    const financial = (value: object) => ({ ...value, block: null });
    const preparedFor = async (id: bigint, block: { number: bigint; hash: string }) => {
      uint(id, 256, true); await checkGraph(block);
      // Sealed build-6 Core._positionMarket is mapping(uint256 => bytes32), slot18.
      const slot = keccak256(AbiCoder.defaultAbiCoder().encode(['uint256', 'uint256'], [id, 18n]));
      const marketId = await readProvider.send('eth_getStorageAt', [candidate.core, slot, { blockHash: block.hash, requireCanonical: true }]);
      await guard();
      const pair = preparedScope?.candidate.pairs.find(pair => same(marketId, pair.marketId));
      if (!pair) throw new Error('Prepared position has no canonical market.');
      let reader = preparedReaders.get(pair.marketId);
      if (!reader) {
        reader = createPreparedOwnerPoolSnapshotReader({ signer, owner: ownerAddress, candidate, marketId: pair.marketId,
          readCapability: capability, provider: readProvider, guard, attest: checkGraph });
        preparedReaders.set(pair.marketId, reader);
      }
      return { reader, pair };
    };
    const readPreparedAt = async (id: bigint, block: { number: bigint; hash: string }, issued?: PreparedPoolSnapshotProducer,
      onVerifiedState?: (state: PreparedPoolSelectedState) => void) => {
      const { reader, pair } = await preparedFor(id, block), producer = issued ?? preparedProducers.get(id);
      if (!producer) throw new Error('Prepared position needs an authenticated fund or snapshot producer.');
      // issue() already authenticates this exact canonical block and owner envelopes.
      if (issued && (issued.positionId !== id || issued.block.number !== block.number || !same(issued.block.hash, block.hash)))
        throw new Error('Fresh position producer block changed.');
      const fresh = await reader.current(producer, block, !!issued, onVerifiedState), pub = await publicState(id, block, producer.status === 4n);
      requireCurrentPoolProof(pub.context.toLowerCase() === fresh.context.toLowerCase() && pub.status === fresh.status &&
        [pub.positionRevision, pub.ownershipRevision, pub.lifecycleRevision].every((v, i) => v === fresh.revisions[i]),
      'Prepared position public state differs from its producer.');
      return Object.freeze({ positionId: id, owner: ownerAddress, core: candidate.core, nft, chainId, graph: candidate.graph,
        packageSha256: candidate.packageSha256, block, ...pub, amounts: fresh.amounts, producerKind: fresh.kind,
        marketId: pair.marketId, poolTokens: pair.tokens, producerHash:fresh.transactionHash, readyToSign: false as const });
    };
    const readAt = async (id:bigint, block:{number:bigint;hash:string}, closed=false) => {
      await checkGraph(block);
      const state = await publicState(id,block,closed);
      const amounts = state.status === 3n ? null : await (async () => {
        const snapshot = await call(abi,candidate.core,'poolSnapshot',[id],block);
        if (snapshot[0] !== state.context) throw new Error('Private position context differs from its public state.');
        // Only the owner envelope is readable; never decrypt the global ciphertext.
        const values = snapshot[1].map((value: {userCiphertext:{ciphertextHigh:bigint;ciphertextLow:bigint}}) => decryptPrivateUint256Output(signer,value.userCiphertext));
        await guard(); return checkCurrentPoolPositionValues(values);
      })();
      await checkGraph(block);
      return Object.freeze({positionId:id,owner:ownerAddress,core:candidate.core,nft,chainId,graph:candidate.graph,
        packageSha256:candidate.packageSha256,block,...state,amounts,
        marketId:undefined,poolTokens:undefined,
        producerKind:undefined,readyToSign:false as const});
    };
    const readRecoveryClaims = (positionId: bigint, marketId: string, blockHash: string) =>
      readCurrentClosedPoolRecovery({graph: candidate.graph, core: candidate.core, owner: ownerAddress,
        positionId, marketId, blockHash, guard, rpc: (method, params) => readProvider.send(method, params)});
    const readPositionWithState = async (id:bigint, options?: {producerHash?:string;metadataOnly?:true},
      onVerifiedState?: (state: PreparedPoolSelectedState) => void) => {
      if (isPrepared) {
        const block = await head(), { reader, pair } = await preparedFor(id, block);
        const pub = await publicState(id, block, true);
        const recoveryClaims = pub.status === 4n && usesClosedPoolRecoveryLayout(candidate.graph)
          ? await readRecoveryClaims(id, pair.marketId, block.hash)
          : undefined;
        const withRecovery = <T extends object>(snapshot: T) => recoveryClaims ? Object.freeze({...snapshot, recoveryClaims}) : snapshot;
        const metadata = () => withRecovery(Object.freeze({positionId:id,owner:ownerAddress,core:candidate.core,nft,chainId,graph:candidate.graph,
          packageSha256:candidate.packageSha256,block,...pub,amounts:null,producerKind:undefined,
          marketId:pair.marketId,poolTokens:pair.tokens,readyToSign:false as const}));
        const pendingRecovery = recoveryClaims?.some(Boolean) && !options?.producerHash;
        if (pub.status === 3n || options?.metadataOnly || pendingRecovery) {
          if (pub.status === 3n) preparedProducers.delete(id);
          if (options?.producerHash) throw new Error('Activate this received claim before reading private amounts.');
          return metadata();
        }
        let producerHash = options?.producerHash, discovered=false;
        if (pub.status === 4n && preparedProducers.get(id)?.status !== 4n) preparedProducers.delete(id);
        if (!producerHash && !preparedProducers.has(id)) {
          const logs = await readProvider.getLogs({address:candidate.core,
            fromBlock:Number(preparedScope!.candidate.attestationBlock.number),toBlock:Number(block.number),
            topics:[snapshotEvents.getEvent('PoolSnapshotRefreshed')!.topicHash,toBeHex(id,32)]});
          await guard();
          if (logs.length > 256) throw new Error('Position snapshot history exceeds its read bound. Use private refresh.');
          const latest = [...logs].sort((a,b)=>b.blockNumber-a.blockNumber||b.index-a.index)[0];
          if (!latest) return metadata();
          const event = snapshotEvents.parseLog({topics:[...latest.topics],data:latest.data});
          if (latest.removed || !same(latest.address,candidate.core) || latest.blockNumber>Number(block.number) ||
            !event || event.args.positionId!==id) throw new Error('Position snapshot discovery changed.');
          if (!same(event.args.context,pub.context)) return metadata();
          producerHash=latest.transactionHash;discovered=true;
        }
        if(discovered){
          const view=await reader.readSnapshot(id,producerHash!);
          const current=await publicState(id,view.block,true);
          requireCurrentPoolProof(same(current.context,view.context)&&current.status===view.status&&
            [current.positionRevision,current.ownershipRevision,current.lifecycleRevision].every((v,i)=>v===view.revisions[i])&&view.revisions[3]===1n,
          'Position view differs from its authenticated snapshot.');
          return withRecovery(Object.freeze({positionId:id,owner:ownerAddress,core:candidate.core,nft,chainId,graph:candidate.graph,
            packageSha256:candidate.packageSha256,block:view.block,...current,amounts:view.amounts,producerKind:view.kind,
            marketId:pair.marketId,poolTokens:pair.tokens,producerHash,readyToSign:false as const}));
        }
        if (producerHash) {
          const proof = await reader.canonical(producerHash);
          if (!proof) throw new Error('Prepared position producer is unavailable.');
          const snapshotData = abi.encodeFunctionData('poolSnapshot', [id]);
          const managed = abi.parseTransaction({ data: proof.data });
          const kind = proof.data.toLowerCase() === snapshotData.toLowerCase() ? 'snapshot' :
            managed?.name === 'managePoolPosition' && managed.args[2] === 6n ? 'activate' :
              managed?.name === 'managePoolPosition' && managed.args[2] === 5n ? 'resume' : 'fund';
          // This authenticates stored envelopes, not independent funding accounting.
          const issued = await reader.issue(id, kind, producerHash, kind !== 'snapshot' ? proof.data : undefined);
          if (pub.status === 4n && issued.status !== 4n) return metadata();
          const snapshot = await readPreparedAt(id, issued.block, issued, onVerifiedState);
          preparedProducers.set(id, issued); return withRecovery(snapshot);
        }
        return withRecovery(await readPreparedAt(id, block, undefined, onVerifiedState));
      }
      return readAt(id,await head());
    };
    const readPosition = (id: bigint, options?: {producerHash?:string;metadataOnly?:true}) => readPositionWithState(id, options);
    type OwnerActionRequest = {
      positionId: bigint; expectedContext: string; action: CurrentPoolOwnerAction; producerHash?: string;
      fraction?: readonly [bigint,bigint]; minimums?: readonly [bigint,bigint]; recipient?: string;
      confirm: (review: {snapshot: Awaited<ReturnType<typeof readPosition>>; action: CurrentPoolOwnerAction; recipient: string | null;
        fraction: readonly [bigint,bigint] | null; minimums: readonly [bigint,bigint] | null}) => Promise<boolean>;
    };
    const closedRecoveryAt = async (positionId: bigint, block: {number: bigint; hash: string}) => {
      const {pair} = await preparedFor(positionId, block);
      const state = await publicState(positionId, block, true);
      requireCurrentPoolProof(state.status === 4n, 'Pool recovery needs a closed position.');
      const recoveryClaims = await readRecoveryClaims(positionId, pair.marketId, block.hash);
      return {state, recoveryClaims, pair};
    };
    const recoverySnapshot = (positionId: bigint, after: Awaited<ReturnType<typeof closedRecoveryAt>>, block: {number: bigint; hash: string}) =>
      Object.freeze({positionId, owner: ownerAddress, core: candidate.core, nft, chainId, graph: candidate.graph,
        packageSha256: candidate.packageSha256, block, ...after.state, marketId: after.pair.marketId,
        poolTokens: after.pair.tokens, amounts: null, producerKind: undefined, recoveryClaims: after.recoveryClaims, readyToSign: false as const});
    const recoveryReceipt = async (reader: Awaited<ReturnType<typeof preparedFor>>['reader'], hash: string, data: string) => {
      const proof = await reader.canonical(hash);
      if (!proof) return null;
      requireCurrentPoolProof(same(proof.data, data) && proof.block.number > 0n, 'Pool recovery receipt calldata changed.');
      const number = proof.block.number - 1n;
      await guard();
      const raw = await readProvider.send('eth_getBlockByNumber', [`0x${number.toString(16)}`, false]);
      await guard();
      if (!raw || typeof raw.number !== 'string' || BigInt(raw.number) !== number ||
          typeof raw.hash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(raw.hash)) throw new Error('Pool recovery parent block is unavailable.');
      return {proof, parent: {number, hash: raw.hash as string}};
    };
    const verifyRecoveryState = async (positionId: bigint, marketId: string, expectedContext: string,
      mined: {number: bigint; hash: string}, verifyHistory: () => ReturnType<typeof closedRecoveryAt>, tokenIndex?: 0 | 1) => {
      try {
        const after = await verifyHistory();
        return {snapshot: recoverySnapshot(positionId, after, mined), privateAccountingVerified: true as const};
      } catch (error) {
        if (!isCurrentDexPrunedState(error)) throw error;
      }
      const current = await head(), after = await closedRecoveryAt(positionId, current);
      requireCurrentPoolProof(current.number >= mined.number && (current.number > mined.number || same(current.hash, mined.hash)) &&
        after.pair.marketId === marketId && !same(after.state.context, expectedContext) && (tokenIndex === undefined || !after.recoveryClaims[tokenIndex]),
        'Current Pool recovery state differs from the verified receipt.');
      return {snapshot: recoverySnapshot(positionId, after, current), privateAccountingVerified: false as const};
    };
    const recoveryClaim = ({positionId, expectedContext, tokenIndex}: RecoveryClaim) => {
      if (!usesClosedPoolRecoveryLayout(candidate.graph) || (tokenIndex !== 0 && tokenIndex !== 1))
        throw new Error('Unsupported Pool recovery action.');
      const action = currentPoolClaimActions[tokenIndex];
      const data = abi.encodeFunctionData('managePoolPosition', [positionId, expectedContext, currentPoolActionId(action), '0x']);
      const requireClaim = async (block: {number: bigint; hash: string}) => {
        const closed = await closedRecoveryAt(positionId, block);
        requireCurrentPoolProof(same(closed.state.context, expectedContext) && closed.recoveryClaims[tokenIndex],
          'Selected Pool recovery claim is unavailable. Refresh the position.');
        return closed;
      };
      const verify = async (hash: string) => {
        const {pair, reader} = await preparedFor(positionId, await head());
        const token = pair.tokens[tokenIndex];
        const mined = await recoveryReceipt(reader, hash, data);
        if (!mined) return null;
        const {proof, parent} = mined;
        const tokenLogs = proof.logs.filter(log => candidate.tokens.some(([address]) => same(log.address, address)));
        requireCurrentPoolProof(tokenLogs.length === 1 && same(tokenLogs[0].address, token) && !proof.logs.some(log => same(log.address, nft)),
          'Pool recovery token movement differs from the selected leg.');
        const log = tokenLogs[0], parsed = transfer.parseLog({data: log.data, topics: [...log.topics]});
        if (!parsed) throw new CurrentPoolProofMismatch('Pool recovery payout event is missing.');
        const encoded = transfer.encodeEventLog(parsed.fragment, parsed.args);
        requireCurrentPoolProof(same(parsed.args.from, candidate.core) && same(parsed.args.to, ownerAddress) &&
          same(encoded.data, log.data) && encoded.topics.length === log.topics.length &&
          encoded.topics.every((topic, index) => same(topic, log.topics[index])), 'Pool recovery payout event differs from the selected owner.');
        const payout = decryptPrivateUint256Output(signer, parsed.args.receiverValue);
        await guard();
        const state = await verifyRecoveryState(positionId, pair.marketId, expectedContext, proof.block, async () => {
          const before = await requireClaim(parent), after = await closedRecoveryAt(positionId, proof.block);
          requireCurrentPoolProof(before.pair.marketId === pair.marketId && after.pair.marketId === pair.marketId &&
            after.state.positionRevision === before.state.positionRevision + 1n &&
            after.state.ownershipRevision === before.state.ownershipRevision && after.state.lifecycleRevision === before.state.lifecycleRevision &&
            !same(after.state.context, expectedContext) && !after.recoveryClaims[tokenIndex] &&
            after.recoveryClaims[1 - tokenIndex] === before.recoveryClaims[1 - tokenIndex], 'Pool recovery claim state differs from the selected leg.');
          const [walletBefore] = await reader.wallets(parent, token), [walletAfter] = await reader.wallets(proof.block, token);
          requireCurrentPoolProof(walletBefore && walletAfter && same(walletBefore.token, token) && same(walletAfter.token, token) &&
            walletAfter.balance === walletBefore.balance + payout && walletAfter.allowance === walletBefore.allowance,
            'Pool recovery wallet accounting differs from the confirmed payout.');
          return after;
        }, tokenIndex);
        requireCurrentPoolProof(identical(await reader.canonical(hash), proof), 'Pool recovery receipt changed after private checks.');
        await guard();
        const result = Object.freeze({positionId, token, tokenIndex, action, data, payout, transactionHash: hash, block: proof.block,
          ...state, recoveryClaims: state.snapshot.recoveryClaims,
          status: state.privateAccountingVerified ? 'recovery-claim-verified' as const : 'recovery-receipt-verified' as const, readyToSign: false as const});
        verifiedRecoveryResults.set(result, signer);
        return result;
      };
      return {data, action, requireClaim, verify};
    };
    const verifyRecoveryClaim = (request: RecoveryClaim, hash: string) => recoveryClaim(request).verify(hash);
    const prepareRecoveryClaim = async (request: RecoveryClaim & {
      confirm: (review: Readonly<{positionId: bigint; token: string}>) => Promise<boolean>;
    }) => {
      const {positionId, tokenIndex, confirm} = request;
      if (typeof confirm !== 'function') throw new Error('Pool recovery confirmation is required.');
      const {data, action, requireClaim, verify} = recoveryClaim(request);
      const {pair} = await requireClaim(await head());
      const token = pair.tokens[tokenIndex];
      const assertBeforeSend = async () => {
        const current = await requireClaim(await head());
        requireCurrentPoolProof(current.pair.marketId === pair.marketId, 'Pool recovery market changed.');
      };
      if (await confirm(Object.freeze({positionId, token})) !== true) { await guard(); return null; }
      await assertBeforeSend();
      const prepared = Object.freeze({chainId, from: ownerAddress, to: candidate.core, value: 0n, data,
        graph: candidate.graph, packageSha256: candidate.packageSha256, positionId, tokenIndex, token, action, recipient: null,
        assertCurrent: guard, assertBeforeSend, readResult: verify, readyToSign: false as const});
      preparedSessions.set(prepared, signer);
      return prepared;
    };
    const requireOpenForEscrow = async (positionId: bigint, expectedContext: string, block: {number: bigint; hash: string}) => {
      const {pair} = await preparedFor(positionId, block);
      const state = await publicState(positionId, block, true);
      requireCurrentPoolProof(state.status !== 4n && same(state.context, expectedContext), 'Pool close context changed. Refresh the position.');
      return {state, pair};
    };
    const verifyEscrowClose = async ({positionId, expectedContext, data}: EscrowClose, hash: string) => {
      if (!usesClosedPoolRecoveryLayout(candidate.graph)) throw new Error('Unsupported Pool close-to-escrow.');
      const action = 'close-to-escrow' as const;
      const args = abi.decodeFunctionData('managePoolPosition', data);
      requireCurrentPoolProof(args[0] === positionId && same(args[1], expectedContext) && args[2] === currentPoolActionId(action) &&
        same(abi.encodeFunctionData('managePoolPosition', args), data), 'Pool close-to-escrow calldata changed.');
      assertCurrentPoolEscrowCloseInputs(args[3]);
      const {pair, reader} = await preparedFor(positionId, await head());
      const mined = await recoveryReceipt(reader, hash, data);
      if (!mined) return null;
      const {proof, parent} = mined;
      decodeCurrentPoolNftTransfer(proof.logs, nft, ownerAddress, zeroAddress, positionId);
      requireCurrentPoolProof(!proof.logs.some(log => candidate.tokens.some(([token]) => same(log.address, token))),
        'Pool close-to-escrow moved tokens before a claim.');
      const state = await verifyRecoveryState(positionId, pair.marketId, expectedContext, proof.block, async () => {
        const before = await requireOpenForEscrow(positionId, expectedContext, parent), after = await closedRecoveryAt(positionId, proof.block);
        requireCurrentPoolProof(before.pair.marketId === pair.marketId && after.pair.marketId === pair.marketId &&
          after.state.positionRevision === before.state.positionRevision + 1n && after.state.lifecycleRevision === before.state.lifecycleRevision + 1n &&
          after.state.ownershipRevision === before.state.ownershipRevision && !same(after.state.context, expectedContext) &&
          after.recoveryClaims.every(Boolean), 'Pool close-to-escrow state differs from the confirmed close.');
        for (const token of pair.tokens) {
          const beforeWallet = await reader.wallets(parent, token), afterWallet = await reader.wallets(proof.block, token);
          requireCurrentPoolProof(beforeWallet.length === 1 && afterWallet.length === 1 && same(beforeWallet[0].token, token) &&
            identical(beforeWallet, afterWallet), 'Pool close-to-escrow moved the selected wallet balance or allowance.');
        }
        return after;
      });
      requireCurrentPoolProof(identical(await reader.canonical(hash), proof), 'Pool close-to-escrow receipt changed after checks.');
      await guard();
      const result = Object.freeze({action, positionId, data, transactionHash: hash, block: proof.block,
        ...state, status: state.privateAccountingVerified ? 'close-to-escrow-verified' as const : 'recovery-receipt-verified' as const, readyToSign: false as const});
      verifiedRecoveryResults.set(result, signer);
      return result;
    };
    const prepareEscrowClose = async (request: OwnerActionRequest) => {
      const {positionId, expectedContext, minimums, confirm} = request;
      if (!usesClosedPoolRecoveryLayout(candidate.graph) || typeof confirm !== 'function' || minimums?.length !== 2 ||
          request.fraction !== undefined || request.recipient !== undefined) throw new Error('Review both minimums for Pool close-to-escrow.');
      const floors = Object.freeze([minimums[0], minimums[1]] as const);
      floors.forEach(floor => uint(floor, 256));
      const action = 'close-to-escrow' as const;
      const snapshot = await readPosition(positionId, {metadataOnly: true});
      requireCurrentPoolProof(snapshot.status !== 4n && same(snapshot.context, expectedContext), 'Pool close context changed. Refresh the position.');
      const assertBeforeSend = async () => {
        const {pair} = await requireOpenForEscrow(positionId, expectedContext, await head());
        requireCurrentPoolProof(pair.marketId === snapshot.marketId, 'Pool close market changed.');
      };
      if (await confirm(Object.freeze({snapshot, action, recipient: null, fraction: null, minimums: floors})) !== true) { await guard(); return null; }
      await assertBeforeSend();
      const selector = abi.getFunction('managePoolPosition')!.selector, protectedMinimums = [];
      for (const floor of floors) {
        await guard();
        protectedMinimums.push(await encryptPrivateUint256Input(signer, floor, candidate.core, selector));
        await guard();
      }
      const data = abi.encodeFunctionData('managePoolPosition', [positionId, expectedContext, currentPoolActionId(action), encodeCurrentPoolExit(null, protectedMinimums)]);
      const prepared = Object.freeze({chainId, from: ownerAddress, to: candidate.core, value: 0n, data,
        graph: candidate.graph, packageSha256: candidate.packageSha256, positionId, action, recipient: null,
        assertCurrent: guard, assertBeforeSend, readResult: (hash: string) => verifyEscrowClose({positionId, expectedContext, data}, hash), readyToSign: false as const});
      preparedSessions.set(prepared, signer);
      return prepared;
    };
    const transactionScopedSnapshots = candidateKey === 'cheap-history' && usesTransactionScopedPoolSnapshots(candidate);
    const verifyPlainSnapshot = async (id: bigint, hash: string, notBefore = 0n) => {
      requireCurrentPoolProof(transactionScopedSnapshots && !preparedCloses.get(signer)?.has(id), 'This snapshot needs its original financial verifier.');
      const block = await head(), { reader } = await preparedFor(id, block);
      const data = abi.encodeFunctionData('poolSnapshot', [id]), proof = await reader.canonical(hash);
      requireCurrentPoolProof(!!proof && same(proof.data, data) && proof.block.number >= notBefore, 'Prepared snapshot call changed.');
      // The snapshot call of an admitted graph only writes owner snapshot output/context; intervening market activity is independent.
      const producer = await reader.issue(id, 'snapshot', hash, data);
      requireCurrentPoolProof(producer.status === 1n, 'Plain snapshot requires an active Pool claim.');
      const snapshot = await readPreparedAt(id, producer.block, producer);
      requireCurrentPoolProof(identical(await reader.canonical(hash), proof), 'Prepared snapshot canonical receipt changed after position reads.');
      await guard();
      preparedProducers.set(id, producer);
      let sources = completedSnapshotSources.get(signer);
      if (!sources) { sources = new Map(); completedSnapshotSources.set(signer, sources); }
      sources.set(snapshotSourceKey(id), producer.transactionHash);
      const result = Object.freeze({ action: 'snapshot' as const, positionId: id, transactionHash: hash, producerHash: hash, producer, snapshot,
        status: 'active-snapshot-verified' as const, privateAccountingVerified: false as const, readyToSign: false as const });
      verifiedPlainSnapshots.set(result, signer); return result;
    };
    const verifySupersededPlainSnapshot = async (id: bigint, originalHash: string, latestSnapshotHash: string) => {
      requireCurrentPoolProof(transactionScopedSnapshots && !preparedCloses.get(signer)?.has(id), 'This snapshot needs its original financial verifier.');
      const block = await head(), { reader } = await preparedFor(id, block);
      const proof = await reader.verifySupersededSnapshot(id, originalHash, latestSnapshotHash);
      await guard();
      const result = Object.freeze({ action: 'snapshot-recovery' as const, status: 'superseded-snapshot-recovery-only' as const,
        positionId: id, transactionHash: originalHash, latestSnapshotHash, chainId, owner: ownerAddress, core: candidate.core,
        graph: candidate.graph, packageSha256: candidate.packageSha256, ...proof,
        privateAccountingVerified: false as const, readyToSign: false as const });
      verifiedSupersededSnapshots.set(result, signer); return result;
    };
    const prepareSnapshot = async ({positionId:id,confirm}:{positionId:bigint;
      confirm:(review:{positionId:bigint;closed:boolean;gasCap:bigint})=>Promise<boolean>}) => {
      if (isPrepared) {
        if (typeof confirm !== 'function') throw new Error('Snapshot confirmation is required.');
        const block = await head(), { reader, pair } = await preparedFor(id, block);
        const pub = await publicState(id, block, true), closed = pub.status === 4n;
        requireCurrentPoolProof([1n, 2n, 4n].includes(pub.status), 'Prepared Pool snapshot status is unsupported.');
        let before = await reader.selectedState(id, block), wallets = await reader.wallets(block);
        const managed = preparedCloses.get(signer)?.get(id);
        const freshBaseline = candidateKey === 'cheap-history' && pub.status === 1n && !managed;
        let baselineSealed = false;
        const replacementFrom = managed?.transactionHash ?? preparedProducers.get(id)?.transactionHash ?? completedSnapshotSources.get(signer)?.get(snapshotSourceKey(id));
        if (managed) requireCurrentPoolProof(same(managed.owner, ownerAddress) && closed === (managed.expected.action === 'close') &&
          identical(financial(before), financial(managed.state)) && identical(wallets, managed.wallets) &&
          identical(await reader.canonical(managed.transactionHash), managed.proof),
        'Prepared close verification dependencies changed.');
        requireCurrentPoolProof(wallets.length === candidate.tokens.length && wallets.every((wallet, i) => same(wallet.token, candidate.tokens[i][0])),
          'Prepared snapshot needs all four canonical wallets.');
        const data = abi.encodeFunctionData('poolSnapshot', [id]);
        const checkSnapshotIdentity = async () => {
          const current = await head(), resolved = await preparedFor(id, current);
          requireCurrentPoolProof(resolved.pair.marketId === pair.marketId, 'Prepared snapshot market changed before signing.');
          if (freshBaseline) {
            const observed = await publicState(id, current);
            requireCurrentPoolProof(observed.status === pub.status && observed.ownershipRevision === pub.ownershipRevision &&
              observed.lifecycleRevision === pub.lifecycleRevision, 'Prepared snapshot ownership or lifecycle changed before signing.');
          }
          return current;
        };
        const assertBeforeSend = async () => {
          const current = await checkSnapshotIdentity();
          const observedState = await reader.selectedState(id, current), observedWallets = await reader.wallets(current);
          requireCurrentPoolProof(observedWallets.length === candidate.tokens.length && observedWallets.every((wallet, i) => same(wallet.token, candidate.tokens[i][0])),
            'Prepared snapshot needs all four canonical wallets.');
          // Refresh reviews identity and fees, not stale amounts. Seal the last baseline before the wallet request.
          if (freshBaseline && !baselineSealed) { before = observedState; wallets = observedWallets; }
          else {
            requireCurrentPoolProof(identical(financial(observedState), financial(before)), 'Prepared snapshot state changed before signing.');
            requireCurrentPoolProof(identical(observedWallets, wallets), 'Prepared snapshot wallet state changed before signing.');
          }
          if (managed) requireCurrentPoolProof(identical(await reader.canonical(managed.transactionHash), managed.proof),
            'Prepared close receipt changed before snapshot signing.');
        };
        if (!await confirm({ positionId: id, closed, gasCap: 30_000_000n })) { await guard(); return null; }
        // An active refresh reviews identity and fees; capture its full baseline once at final signing.
        if (freshBaseline) await checkSnapshotIdentity(); else await assertBeforeSend();
        const sealBeforeSend = () => { baselineSealed = true; };
        const readResult = async (hash: string) => {
          requireCurrentPoolProof(!freshBaseline || baselineSealed, 'Prepared snapshot signing baseline was not sealed.');
          if (freshBaseline && transactionScopedSnapshots) return verifyPlainSnapshot(id, hash, before.block.number);
          const producer = await reader.issue(id, 'snapshot', hash, data);
          requireCurrentPoolProof(producer.block.number >= before.block.number, 'Prepared snapshot predates review.');
          const proof = await reader.canonical(hash);
          requireCurrentPoolProof(!!proof && proof.data.toLowerCase() === data.toLowerCase() && proof.block.number >= before.block.number, 'Prepared snapshot call changed.');
          const after = await reader.selectedState(id, producer.block);
          checkPreparedPoolSnapshotOnlyChange(before, after);
          const afterWallets = await reader.wallets(producer.block);
          requireCurrentPoolProof(identical(afterWallets, wallets), 'Prepared snapshot changed wallet balances/allowances.');
          if (managed) {
            requireCurrentPoolProof(identical(await reader.canonical(managed.transactionHash), managed.proof),
              'Prepared close canonical receipt changed.');
            const [closeReceipt, snapshotReceipt] = await Promise.all([
              readProvider.getTransactionReceipt(managed.transactionHash), readProvider.getTransactionReceipt(hash)]);
            await guard();
            requireCurrentPoolProof(!!closeReceipt && !!snapshotReceipt &&
              same(closeReceipt.hash, managed.transactionHash) && same(snapshotReceipt.hash, hash) &&
              same(closeReceipt.blockHash, managed.proof.block.hash) && same(snapshotReceipt.blockHash, proof!.block.hash) &&
              (proof!.block.number > managed.proof.block.number ||
                proof!.block.number === managed.proof.block.number &&
                Number.isSafeInteger(closeReceipt.index) && Number.isSafeInteger(snapshotReceipt.index) &&
                closeReceipt.index >= 0 && snapshotReceipt.index > closeReceipt.index),
            'Prepared close snapshot must follow its confirmed management transaction.');
            checkPreparedPoolManagementSnapshot({ candidate, expected: managed.expected, managed: managed.state, snapshot: after,
              observedAmounts: producer.amounts, managedWallets: managed.wallets, snapshotWallets: afterWallets });
          }
          await reader.current(producer, producer.block);
          requireCurrentPoolProof(identical(await reader.canonical(hash), proof), 'Prepared snapshot canonical receipt changed.');
          const snapshot = await readPreparedAt(id, producer.block, producer);
          requireCurrentPoolProof(identical(await reader.canonical(hash), proof), 'Prepared snapshot canonical receipt changed after position reads.');
          if (managed) requireCurrentPoolProof(identical(await reader.canonical(managed.transactionHash), managed.proof),
            'Prepared close canonical receipt changed after snapshot reads.');
          preparedProducers.set(id, producer);
          let sources = completedSnapshotSources.get(signer);
          if (!sources) { sources = new Map(); completedSnapshotSources.set(signer, sources); }
          sources.set(snapshotSourceKey(id), producer.transactionHash);
          if (managed) preparedCloses.get(signer)?.delete(id);
          return Object.freeze({ action: 'snapshot' as const, positionId: id, transactionHash: hash, producerHash: hash, producer, snapshot,
            status: closed ? managed ? 'closed-proof-verified' as const : 'closed-snapshot-verified' as const : 'active-snapshot-verified' as const,
            privateAccountingVerified: !!managed, readyToSign: false as const });
        };
        const prepared = Object.freeze({ chainId, from: ownerAddress, to: candidate.core, value: 0n, data, graph: candidate.graph,
          packageSha256: candidate.packageSha256, positionId: id, marketId: pair.marketId, poolTokens: pair.tokens,
          action: 'snapshot' as const, closed, replacementFrom, recipient: null, assertCurrent: guard,
          assertBeforeSend, captureBaselineAtSigning: freshBaseline, sealBeforeSend, readResult, readyToSign: false as const });
        preparedSessions.set(prepared, signer); return prepared;
      }
      // decision-034 (CW-140.12): the fa71 native signed snapshot was removed.
      throw new Error('Signed snapshot requires the prepared Pool candidate.');
    };
    const requireEoaRecipient = async (recipient:string, block:{hash:string}) => {
      await guard();
      const code=await readProvider.send('eth_getCode',[recipient,{blockHash:block.hash,requireCanonical:true}]);
      await guard();
      if(code!=='0x')throw new Error('Only EOA NFT recipients have current native admission. Contract or malformed recipient code is not admitted.');
    };
    const previewKey = (id: bigint) => `${candidate.graph}:${id}`;
    const previewContext = (data: string, state: PreparedPoolSelectedState) => computePoolExitPreviewContext(data, {
      chainId, core: candidate.core, releaseId: preparedScope!.candidate.releaseId, marketId: state.marketId,
      owner: ownerAddress, marketWords: state.markets[state.marketId], anchors: state.anchors }, packed);
    const prepareExitPreview = async (request: { positionId: bigint; expectedContext: string; producerHash?: string;
      fraction: readonly [bigint, bigint]; confirm: (review: { snapshot: Awaited<ReturnType<typeof readPosition>>;
        fraction: readonly [bigint, bigint]; gasCap: bigint }) => Promise<boolean> }) => {
      requireCurrentPoolProof(exitCandidate, 'Pool exit preview needs the exact exit candidate.');
      const id = request.positionId, expected = request.expectedContext;
      requireCurrentPoolProof(request.fraction?.length === 2 && typeof request.confirm === 'function', 'Review a private exit fraction.');
      const fraction = Object.freeze([...request.fraction]) as readonly [bigint, bigint]; fraction.forEach(v => uint(v, 128, true));
      requireCurrentPoolProof(fraction[0] < fraction[1], 'Use Close for a full withdrawal.');
      const before = await readPosition(id, request.producerHash ? { producerHash: request.producerHash } : undefined);
      requireCurrentPoolProof(before.context === expected && before.status === 1n && !!before.amounts,
        'Exit preview needs a fresh authenticated owner claim.');
      const amounts = before.amounts!, { reader, pair } = await preparedFor(id, before.block);
      const state = await reader.selectedState(id, before.block), wallets = await reader.wallets(before.block);
      requireCurrentPoolProof(wallets.length === candidate.tokens.length && wallets.every((wallet, i) => same(wallet.token, candidate.tokens[i][0])),
        'Exit preview needs all four canonical wallets.');
      const assertBeforeSend = async () => {
        const block = await head(); await readPreparedAt(id, block);
        requireCurrentPoolProof(identical(financial(await reader.selectedState(id, block)), financial(state)) &&
          identical(await reader.wallets(block), wallets), 'Exit preview dependencies changed before signing.');
      };
      if (await request.confirm(Object.freeze({ snapshot: before, fraction, gasCap: currentPoolOwnerGasCap('withdraw') })) !== true) { await guard(); return null; }
      await assertBeforeSend();
      const encrypted = [];
      for (const value of packed ? [packPoolInputPair(...fraction)] : fraction) { await guard(); encrypted.push(await (packed ? encryptPrivateUint256Input : encryptPrivateUint128Input)(signer, value,
        candidate.core, abi.getFunction('managePoolPosition')!.selector)); await guard(); }
      const data = encodePoolExitPreview(id, expected, encrypted, packed), context = previewContext(data, state);
      const readResult = async (hash: string) => {
        const proof = await reader.canonical(hash);
        requireCurrentPoolProof(!!proof && same(proof.data, data) && proof.block.number >= before.block.number,
          'Exit preview differs from its confirmed owner call.');
        const confirmed = proof!, event = decodePoolExitPreviewEvent(confirmed.logs, candidate.core, id);
        requireCurrentPoolProof(same(event.context, context), 'Exit preview reserve commitment changed.');
        const after = await reader.selectedState(id, confirmed.block), afterWallets = await reader.wallets(confirmed.block);
        requireCurrentPoolProof(identical(financial(after), financial(state)) && identical(afterWallets, wallets),
          'Exit preview changed financial state or wallets.');
        await guard();
        const values = event.encrypted.map((value: { ciphertextHigh: bigint; ciphertextLow: bigint }) => decryptPrivateUint256Output(signer, value)); await guard();
        const preview = checkPoolExitPreviewValues(values, { ownedShares: amounts.shares, totalShares: amounts.totalShares,
          entitlements: [amounts.amount0, amounts.amount1], fraction });
        const snapshot = await readPreparedAt(id, confirmed.block);
        requireCurrentPoolProof(identical(await reader.canonical(hash), confirmed), 'Exit preview canonical receipt changed after private checks.');
        let retained = exitPreviews.get(signer); if (!retained) { retained = new Map(); exitPreviews.set(signer, retained); }
        retained.set(previewKey(id), Object.freeze({ graph: candidate.graph, owner: ownerAddress, transactionHash: hash,
          data, context, proof: confirmed, state: after, wallets: afterWallets, fraction, amounts: preview }));
        return Object.freeze({ action: 'withdraw' as const, exitPhase: 'preview' as const, positionId: id, transactionHash: hash,
          block: confirmed.block, snapshot, preview, payouts: null, status: 'exit-preview-verified' as const,
          privateAccountingVerified: false as const, readyToSign: false as const });
      };
      const prepared = Object.freeze({ chainId, from: ownerAddress, to: candidate.core, value: 0n, data, graph: candidate.graph,
        packageSha256: candidate.packageSha256, positionId: id, marketId: pair.marketId, poolTokens: pair.tokens,
        action: 'withdraw' as const, exitPhase: 'preview' as const, recipient: null, assertCurrent: guard, assertBeforeSend, readResult, readyToSign: false as const });
      preparedSessions.set(prepared, signer); return prepared;
    };
    const restoreExitPreview = async (request: { positionId: bigint; expectedContext: string; producerHash?: string;
      fraction: readonly [bigint, bigint] }) => {
      requireCurrentPoolProof(exitCandidate, 'Pool exit preview needs the exact exit candidate.');
      const id = request.positionId;
      exitPreviews.get(signer)?.delete(previewKey(id));
      requireCurrentPoolProof(request.fraction?.length === 2, 'Select the completed preview fraction.');
      const fraction = Object.freeze([...request.fraction]) as readonly [bigint, bigint];
      fraction.forEach(v => uint(v, 128, true));
      requireCurrentPoolProof(fraction[0] < fraction[1], 'Use Close for a full withdrawal.');
      // Reuse only state authenticated during this invocation, never an earlier restore.
      const verified: { state?: PreparedPoolSelectedState } = {};
      const capture = (state: PreparedPoolSelectedState) => { verified.state = state; };
      let observed = await readPositionWithState(id, request.producerHash ? { producerHash: request.producerHash } : undefined, capture);
      if (!preparedProducers.has(id) && 'producerHash' in observed && observed.producerHash)
        observed = await readPositionWithState(id, { producerHash: observed.producerHash }, capture);
      requireCurrentPoolProof(observed.context === request.expectedContext && observed.status === 1n && !!observed.amounts,
        'Restore needs a fresh authenticated owner claim.');
      if (!('producerHash' in observed) || !observed.producerHash)
        throw new CurrentPoolProofMismatch('Restore needs an authenticated prepared Pool producer.');
      const snapshot = Object.freeze({ ...observed, producerHash: observed.producerHash }), currentState = verified.state;
      requireCurrentPoolProof(!!currentState && currentState.positionId === id && currentState.graph === candidate.graph &&
        same(currentState.marketId, snapshot.marketId!) && currentState.block.number === snapshot.block.number &&
        same(currentState.block.hash, snapshot.block.hash), 'Restore authenticated state scope changed.');
      const { reader } = await preparedFor(id, snapshot.block);
      const logs = await readProvider.getLogs({ address: candidate.core,
        fromBlock: Number(preparedScope!.candidate.attestationBlock.number), toBlock: Number(snapshot.block.number),
        topics: [new Interface(POOL_EXIT_PREVIEW_ABI).getEvent('PoolExitPreviewed')!.topicHash, toBeHex(id, 32)] });
      await guard();
      requireCurrentPoolProof(logs.length <= 256, 'Exit preview history exceeds its read bound.');
      const latest = [...logs].sort((a, b) => b.blockNumber - a.blockNumber || b.index - a.index)[0];
      if (!latest) return null;
      requireCurrentPoolProof(!latest.removed && same(latest.address, candidate.core) &&
        latest.blockNumber <= Number(snapshot.block.number), 'Exit preview discovery changed.');
      const proof = await reader.canonical(latest.transactionHash);
      requireCurrentPoolProof(!!proof && proof.block.number === BigInt(latest.blockNumber) && same(proof.block.hash, latest.blockHash),
        'Completed exit preview receipt is unavailable or changed.');
      const confirmed = proof!, call = abi.decodeFunctionData('managePoolPosition', confirmed.data);
      requireCurrentPoolProof(call[0] === id && same(call[1], snapshot.context), 'Completed exit preview belongs to a different claim or state.');
      const event = decodePoolExitPreviewEvent(confirmed.logs, candidate.core, id);
      // A stale commitment can be rejected even when the preview's state was pruned.
      requireCurrentPoolProof(same(event.context, previewContext(confirmed.data, currentState!)),
        'Completed exit preview is stale: Pool reserves changed.');
      const state = confirmed.block.number === snapshot.block.number && same(confirmed.block.hash, snapshot.block.hash)
        ? currentState! : await reader.selectedState(id, confirmed.block);
      const wallets = await reader.wallets(confirmed.block);
      requireCurrentPoolProof(wallets.length === candidate.tokens.length && wallets.every((wallet, i) => same(wallet.token, candidate.tokens[i][0])),
        'Exit preview needs all four canonical wallets.');
      requireCurrentPoolProof(identical(financial(currentState!), financial(state)) &&
        identical(await reader.wallets(snapshot.block), wallets), 'Completed exit preview is stale: financial state or wallets changed.');
      const context = previewContext(confirmed.data, state);
      requireCurrentPoolProof(same(event.context, context), 'Exit preview reserve commitment changed.');
      await guard();
      const values = event.encrypted.map((value: { ciphertextHigh: bigint; ciphertextLow: bigint }) => decryptPrivateUint256Output(signer, value)); await guard();
      const amounts = snapshot.amounts!, preview = checkPoolExitPreviewValues(values, { ownedShares: amounts.shares,
        totalShares: amounts.totalShares, entitlements: [amounts.amount0, amounts.amount1], fraction });
      requireCurrentPoolProof(identical(await reader.canonical(latest.transactionHash), confirmed),
        'Exit preview canonical receipt changed after private checks.');
      await guard();
      let retained = exitPreviews.get(signer); if (!retained) { retained = new Map(); exitPreviews.set(signer, retained); }
      retained.set(previewKey(id), Object.freeze({ graph: candidate.graph, owner: ownerAddress, transactionHash: latest.transactionHash,
        data: confirmed.data, context, proof: confirmed, state, wallets, fraction, amounts: preview }));
      return Object.freeze({ action: 'withdraw' as const, exitPhase: 'preview' as const, positionId: id,
        transactionHash: latest.transactionHash, block: confirmed.block, snapshot, preview, payouts: null,
        status: 'exit-preview-verified' as const, privateAccountingVerified: false as const, readyToSign: false as const });
    };
    return Object.freeze({readPosition, verifyPlainSnapshot, verifySupersededPlainSnapshot, prepareSnapshot, prepareExitPreview, restoreExitPreview, prepareRecoveryClaim, verifyRecoveryClaim, verifyEscrowClose,
      readOwnedPositions: async () => {
        const block=await head(), inventory=await readCurrentDexOwnedPositionIds({candidate:candidateKey,owner:ownerAddress,block,
          rpc:(method,params)=>readProvider.send(method,[...params]),assertCurrent:guard});
        const positions:Readonly<{positionId:bigint;status:bigint;context:string;poolTokens?:readonly [string,string]}>[]=[];
        const burned=new Set<bigint>();
        let complete=inventory.complete;
        if(candidateKey==='cheap-history'){
          // CW-140.04: burn history is read once from the deployment block, then only from the last checked block,
          // while that block is still canonical. A changed or missing anchor reads the full range again.
          const origin=Number(preparedScope!.candidate.attestationBlock.number),cacheKey=`${chainId}:${nft.toLowerCase()}:${ownerAddress.toLowerCase()}`;
          const cached=ownedBurnHistory.get(cacheKey);let fromBlock=origin,prior:readonly bigint[]=[];
          if(cached&&cached.toBlock<=Number(block.number)){
            const anchor=await readProvider.send('eth_getBlockByNumber',[`0x${cached.toBlock.toString(16)}`,false]).catch(()=>null);await guard();
            if(anchor&&typeof anchor.hash==='string'&&same(anchor.hash,cached.hash)){fromBlock=cached.toBlock+1;prior=cached.burned;}
          }
          const logs=fromBlock>Number(block.number)?[]:await readProvider.getLogs({address:nft,fromBlock,toBlock:Number(block.number),
            topics:nftAbi.encodeFilterTopics('Transfer',[ownerAddress,zeroAddress])}).catch(()=>null);
          await guard();
          if(!logs||logs.length+prior.length>256)complete=false;
          else{
            for(const log of logs){
              if(log.removed||log.blockNumber<fromBlock||log.blockNumber>Number(block.number))throw new Error('Position burn history changed.');
              const id=BigInt(log.topics[3]);
              decodeCurrentPoolNftTransfer([log],nft,ownerAddress,zeroAddress,id);
              burned.add(id);
            }
            for(const id of prior)burned.add(id);
            ownedBurnHistory.set(cacheKey,Object.freeze({toBlock:Number(block.number),hash:block.hash,burned:Object.freeze([...burned])}));
          }
        }
        for(const positionId of [...inventory.positionIds,...burned]){
          const state=(await call(abi,candidate.core,'poolPublicState',[positionId],block))[0];
          if(state.status===0n){
            if([state.sourceId,state.bucket0Id,state.bucket1Id,state.positionRevision,state.ownershipRevision,state.lifecycleRevision,state.termsRevision].some(value=>value!==0n))
              throw new Error('Unsupported owner position state.');
            continue;
          }
          const verified=await publicState(positionId,block,burned.has(positionId));
          if(burned.has(positionId)&&verified.status!==4n)throw new Error('Burned Pool position is not closed at the selected block.');
          // CW-185: the public market of a position gives its list row the pair (Core._positionMarket, slot 18, as in
          // preparedFor). The read is display only: when it fails, the row has no pair and the list stays valid.
          let poolTokens:readonly [string,string]|undefined;
          if(preparedScope){
            const marketSlot=keccak256(AbiCoder.defaultAbiCoder().encode(['uint256','uint256'],[positionId,18n]));
            const marketId=await readProvider.send('eth_getStorageAt',[candidate.core,marketSlot,{blockHash:block.hash,requireCanonical:true}]).catch(()=>null);await guard();
            const tokens=typeof marketId==='string'?preparedScope.candidate.pairs.find(pair=>same(marketId,pair.marketId))?.tokens:undefined;
            if(tokens)poolTokens=[tokens[0],tokens[1]];
          }
          positions.push(Object.freeze({positionId,status:verified.status,context:verified.context,poolTokens}));
        }
        await guard();
        const canonical=await readProvider.send('eth_getBlockByNumber',[`0x${block.number.toString(16)}`,false]);await guard();
        if(!canonical||BigInt(canonical.number)!==block.number||!same(canonical.hash,block.hash))throw new Error('Position inventory chain head changed. Refresh positions.');
        await checkGraph(block);
        return Object.freeze({positions:Object.freeze(positions),block,complete,readyToSign:false as const});
      }, prepareAction: async (request: OwnerActionRequest) => {
      const action = request.action, id = request.positionId, expected = request.expectedContext;
      if (action === 'close-to-escrow') return prepareEscrowClose(request);
      if (action === 'close' && usesClosedPoolRecoveryLayout(candidate.graph)) throw new Error('This position closes to escrow.');
      if (isPrepared && exitCandidate && (action === 'transfer' || action === 'activate' || action === 'resume')) {
        if (typeof request.confirm !== 'function' || request.minimums !== undefined || request.fraction !== undefined)
          throw new Error('Confirm the Pool ownership action without token inputs.');
        const recipient = action === 'transfer' ? getAddress(request.recipient ?? '') : null;
        if (recipient && (same(recipient, ownerAddress) || recipient === zeroAddress)) throw new Error('Enter another nonzero NFT recipient.');
        if (!recipient && request.recipient !== undefined) throw new Error('Only Transfer has a recipient.');
        const block = await head(), pub = await publicState(id, block), { reader, pair } = await preparedFor(id, block);
        requireCurrentPoolProof(pub.context === expected && (action === 'activate' ? pub.status === 3n :
          action === 'resume' ? pub.status === 2n : [1n, 2n, 3n].includes(pub.status)), 'Pool ownership context or action status changed.');
        const before = action === 'transfer' && pub.status !== 3n ? await readPosition(id, request.producerHash ? { producerHash: request.producerHash } : undefined) :
          Object.freeze({ positionId: id, owner: ownerAddress, core: candidate.core, nft, chainId, graph: candidate.graph,
            packageSha256: candidate.packageSha256, block, ...pub, amounts: null, producerKind: undefined,
            marketId: pair.marketId, poolTokens: pair.tokens, readyToSign: false as const });
        requireCurrentPoolProof(before.context === expected, 'Pool ownership review changed.');
        const state = await reader.selectedState(id, before.block), wallets = await reader.wallets(before.block);
        const recipientBalance = recipient ? (await call(nftAbi, nft, 'balanceOf', [recipient], before.block))[0] as bigint : null;
        const approval = recipient ? (await call(nftAbi, nft, 'getApproved', [id], before.block))[0] as string : null;
        if (recipient) await requireEoaRecipient(recipient, before.block);
        const assertBeforeSend = async () => {
          const currentBlock = await head(), current = await publicState(id, currentBlock);
          requireCurrentPoolProof(current.context === expected && identical(current, pub) &&
            identical(financial(await reader.selectedState(id, currentBlock)), financial(state)) &&
            identical(await reader.wallets(currentBlock), wallets), 'Pool ownership dependencies changed before signing.');
          if (recipient) {
            await requireEoaRecipient(recipient, currentBlock);
            requireCurrentPoolProof((await call(nftAbi, nft, 'balanceOf', [recipient], currentBlock))[0] === recipientBalance &&
              same((await call(nftAbi, nft, 'getApproved', [id], currentBlock))[0], approval!), 'Recipient NFT balance or approval changed.');
          }
        };
        if (await request.confirm(Object.freeze({ snapshot: before, action, recipient, fraction: null, minimums: null })) !== true) { await guard(); return null; }
        await assertBeforeSend();
        const data = recipient ? nftAbi.encodeFunctionData('safeTransferFrom', [ownerAddress, recipient, id]) :
          abi.encodeFunctionData('managePoolPosition', [id, expected, currentPoolActionId(action as 'activate' | 'resume'), '0x']);
        const canonicalTransfer = async (hash: string) => {
          await guard(); const [tx, receipt] = await Promise.all([readProvider.getTransaction(hash), readProvider.getTransactionReceipt(hash)]); await guard();
          requireCurrentPoolProof(!!tx && !!receipt && same(tx.hash, hash) && same(receipt.hash, hash) && tx.chainId === chainId &&
            same(tx.from, ownerAddress) && same(tx.to, nft) && tx.value === 0n && receipt.status === 1 && same(tx.data, data), 'Pool transfer envelope changed.');
          await verifyCurrentDexCanonicalInclusion({ rpc: (method, params) => readProvider.send(method, params), assertCurrent: guard }, tx!, receipt!);
          return Object.freeze({ block: Object.freeze({ number: BigInt(receipt!.blockNumber), hash: receipt!.blockHash.toLowerCase() }), data: tx!.data,
            logs: Object.freeze(receipt!.logs.map(log => Object.freeze({ address: log.address, topics: Object.freeze([...log.topics]), data: log.data }))) });
        };
        const readResult = async (hash: string) => {
          const proof = recipient ? await canonicalTransfer(hash) : await reader.canonical(hash);
          requireCurrentPoolProof(!!proof && same(proof.data, data) && proof.block.number >= before.block.number, 'Pool ownership result call changed.');
          const confirmed = proof!; await checkGraph(confirmed.block);
          requireCurrentPoolProof(!confirmed.logs.some(log => candidate.tokens.some(([token]) => same(log.address, token)) &&
            same(log.topics[0] ?? null, transfer.getEvent('Transfer')!.topicHash)), 'Pool ownership action has token movement.');
          const after = await reader.selectedState(id, confirmed.block), afterWallets = await reader.wallets(confirmed.block);
          checkPreparedPoolOwnershipTransition({ candidate, action, owner: ownerAddress, recipient: recipient ?? undefined,
            before: state, after, beforeWallets: wallets, afterWallets });
          if (recipient) {
            await requireEoaRecipient(recipient, confirmed.block);
            decodeCurrentPoolNftTransfer(confirmed.logs, nft, ownerAddress, recipient, id);
            requireCurrentPoolProof(same((await call(nftAbi, nft, 'ownerOf', [id], confirmed.block))[0], recipient) &&
              (await call(nftAbi, nft, 'balanceOf', [recipient], confirmed.block))[0] === recipientBalance! + 1n &&
              same((await call(nftAbi, nft, 'getApproved', [id], confirmed.block))[0], zeroAddress), 'Transferred NFT owner, recipient balance or approval changed.');
            requireCurrentPoolProof(identical(await canonicalTransfer(hash), confirmed), 'Pool transfer receipt changed after private checks.');
            preparedProducers.delete(id); exitPreviews.get(signer)?.delete(previewKey(id));
            return Object.freeze({ action: 'transfer' as const, positionId: id, recipient, transactionHash: hash, block: confirmed.block,
              status: 'owner-action-verified' as const, privateAccountingVerified: true as const, readyToSign: false as const });
          }
          const issued = await reader.issue(id, action as 'activate' | 'resume', hash, data), snapshot = await readPreparedAt(id, confirmed.block, issued);
          requireCurrentPoolProof(identical(await reader.canonical(hash), confirmed), 'Pool lifecycle receipt changed after private checks.');
          preparedProducers.set(id, issued); exitPreviews.get(signer)?.delete(previewKey(id));
          return Object.freeze({ action, positionId: id, transactionHash: hash, block: confirmed.block, snapshot, payouts: Object.freeze([] as bigint[]),
            status: 'owner-action-verified' as const, privateAccountingVerified: true as const, readyToSign: false as const });
        };
        const prepared = Object.freeze({ chainId, from: ownerAddress, to: recipient ? nft : candidate.core, value: 0n, data,
          graph: candidate.graph, packageSha256: candidate.packageSha256, positionId: id, marketId: pair.marketId, poolTokens: pair.tokens,
          action, recipient, assertCurrent: guard, assertBeforeSend, readResult, readyToSign: false as const });
        preparedSessions.set(prepared, signer); return prepared;
      }
      if (isPrepared) {
        const withdrawing = action === 'withdraw' && exitCandidate;
        const exit = withdrawing ? exitPreviews.get(signer)?.get(previewKey(id)) : undefined;
        if (action !== 'close' && (!withdrawing || !exit)) throw new Error('Prepared Pool action needs its exact management integration; partial withdrawal requires an authenticated exit preview.');
        if (withdrawing) requireCurrentPoolProof(!!exit && same(exit.owner, ownerAddress) && exit.graph === candidate.graph &&
          identical(exit.fraction, request.fraction), 'Withdrawal differs from the reviewed private exit fraction.');
        if (typeof request.confirm !== 'function' || request.minimums?.length !== 2) throw new Error('Enter both minimum payouts and confirm Close.');
        const minimums = Object.freeze([...request.minimums]) as readonly [bigint, bigint]; minimums.forEach(v => uint(v, 256));
        const before = await readPosition(id, request.producerHash ? { producerHash: request.producerHash } : undefined);
        requireCurrentPoolProof(before.context === expected && [1n, 2n].includes(before.status) && !!before.amounts,
          'Prepared close needs a fresh authenticated owner claim.');
        const amounts = before.amounts!;
        requireCurrentPoolProof(amounts.shares > 0n && minimums[0] <= amounts.amount0 && minimums[1] <= amounts.amount1,
          'Prepared close minimum exceeds the current owner entitlement.');
        const { reader, pair } = await preparedFor(id, before.block);
        const state = await reader.selectedState(id, before.block), wallets = await reader.wallets(before.block);
        const checkExit = async () => {
          if (!exit) return;
          requireCurrentPoolProof(identical(financial(state), financial(exit.state)) && identical(wallets, exit.wallets) &&
            same(previewContext(exit.data, state), exit.context) && identical(await reader.canonical(exit.transactionHash), exit.proof) &&
            minimums[0] <= exit.amounts.amount0 && minimums[1] <= exit.amounts.amount1,
          'Authenticated exit preview or minimum payout changed.');
        };
        await checkExit();
        const assertBeforeSend = async () => {
          const block = await head();
          await readPreparedAt(id, block);
          requireCurrentPoolProof(identical(financial(await reader.selectedState(id, block)), financial(state)) &&
            identical(await reader.wallets(block), wallets), 'Prepared close dependencies changed before signing.');
          await checkExit();
        };
        const review = Object.freeze({ snapshot: before, action, recipient: null, fraction: exit?.fraction ?? null, minimums });
        if (await request.confirm(review) !== true) { await guard(); return null; }
        await assertBeforeSend();
        const encrypted = [];
        for (const value of minimums) {
          await guard(); encrypted.push(await encryptPrivateUint256Input(signer, value, candidate.core, abi.getFunction('managePoolPosition')!.selector)); await guard();
        }
        const data = exit ? encodePreviewedPoolWithdrawal(exit.data, exit.context, encrypted, packed) :
          abi.encodeFunctionData('managePoolPosition', [id, expected, 7n, encodeCurrentPoolExit(null, encrypted)]);
        const readResult = async (hash: string) => {
          const proof = await reader.canonical(hash);
          requireCurrentPoolProof(!!proof && proof.data.toLowerCase() === data.toLowerCase() && proof.block.number >= before.block.number,
            'Prepared close differs from its confirmed owner call.');
          const confirmed = proof!, payouts: bigint[] = [];
          for (const token of pair.tokens) {
            const logs = confirmed.logs.filter(log => same(log.address, token) &&
              log.topics[0]?.toLowerCase() === transfer.getEvent('Transfer')!.topicHash.toLowerCase());
            requireCurrentPoolProof(logs.length === 1, 'Prepared close needs exactly one payout per selected token.');
            const log = logs[0], parsed = transfer.parseLog({ topics: [...log.topics], data: log.data })!;
            const encoded = transfer.encodeEventLog(parsed.fragment, parsed.args);
            requireCurrentPoolProof(same(encoded.data, log.data) && identical(encoded.topics.map(v => v.toLowerCase()), log.topics.map(v => v.toLowerCase())) &&
              same(parsed.args.from, candidate.core) && same(parsed.args.to, ownerAddress), 'Prepared close payout event changed.');
            payouts.push(decryptPrivateUint256Output(signer, parsed.args.receiverValue)); await guard();
          }
          if (!exit) decodeCurrentPoolNftTransfer(confirmed.logs, nft, ownerAddress, zeroAddress, id);
          await checkExit();
          const managed = await reader.selectedState(id, confirmed.block), managedWallets = await reader.wallets(confirmed.block);
          const result = checkPreparedPoolManagementTransition({ candidate, owner: ownerAddress,
            request: exit ? { action: 'withdraw-previewed', fraction: exit.fraction, minimums, preview: exit.amounts } :
              { action: 'close', minimums }, receiptStatus: 1, before: state, managed, beforeAmounts: amounts,
            beforeWallets: wallets, managedWallets, tokenFlows: payouts });
          requireCurrentPoolProof(result.status === 'manage-verified-snapshot-required', 'Prepared close result status changed.');
          const pub = await publicState(id, confirmed.block, true);
          requireCurrentPoolProof(pub.status === (exit ? before.status : 4n) && pub.context.toLowerCase() === managed.claim[13] &&
            [pub.positionRevision, pub.ownershipRevision, pub.lifecycleRevision].every((v, i) => v === BigInt(managed.claim[4 + i])),
          'Prepared close public state differs from stored revisions.');
          requireCurrentPoolProof(identical(await reader.canonical(hash), confirmed), 'Prepared close canonical receipt changed after private checks.');
          if (exit) {
            requireCurrentPoolProof(identical(await reader.canonical(exit.transactionHash), exit.proof), 'Exit preview receipt changed after withdrawal checks.');
            const [previewReceipt, withdrawalReceipt] = await Promise.all([
              readProvider.getTransactionReceipt(exit.transactionHash), readProvider.getTransactionReceipt(hash)]); await guard();
            requireCurrentPoolProof(!!previewReceipt && !!withdrawalReceipt && same(previewReceipt.hash, exit.transactionHash) &&
              same(withdrawalReceipt.hash, hash) && same(previewReceipt.blockHash, exit.proof.block.hash) &&
              same(withdrawalReceipt.blockHash, confirmed.block.hash) && (confirmed.block.number > exit.proof.block.number ||
                confirmed.block.number === exit.proof.block.number && Number.isSafeInteger(previewReceipt.index) &&
                Number.isSafeInteger(withdrawalReceipt.index) && previewReceipt.index >= 0 && withdrawalReceipt.index > previewReceipt.index),
            'Withdrawal must follow its authenticated exit preview.');
          }
          let retained = preparedCloses.get(signer); if (!retained) { retained = new Map(); preparedCloses.set(signer, retained); }
          retained.set(id, Object.freeze({ owner: ownerAddress, transactionHash: hash, proof: confirmed, state: managed, wallets: managedWallets,
            expected: result as PreparedPoolManagementExpectation }));
          preparedProducers.delete(id);
          exitPreviews.get(signer)?.delete(previewKey(id));
          return Object.freeze({ action: exit ? 'withdraw' as const : 'close' as const, positionId: id, transactionHash: hash, block: confirmed.block,
            payouts: Object.freeze(payouts), snapshot: Object.freeze({ ...before, ...pub, block: confirmed.block, amounts: null }),
            status: exit ? 'remaining-proof-required' as const : 'closed-proof-required' as const, privateAccountingVerified: false as const, readyToSign: false as const });
        };
        const prepared = Object.freeze({ chainId, from: ownerAddress, to: candidate.core, value: 0n, data,
          graph: candidate.graph, packageSha256: candidate.packageSha256, positionId: id, marketId: pair.marketId, poolTokens: pair.tokens,
          action: exit ? 'withdraw' as const : 'close' as const, exitPhase: exit ? 'withdrawal' as const : undefined,
          recipient: null, assertCurrent: guard, assertBeforeSend, readResult, readyToSign: false as const });
        preparedSessions.set(prepared, signer); return prepared;
      }
      if (!['withdraw','close','activate','resume','transfer'].includes(action) || typeof request.confirm !== 'function') throw new Error('Invalid position action or confirmation.');
      const fraction = action === 'withdraw' ? Object.freeze([...(request.fraction ?? [])]) : null;
      const minimums = action === 'withdraw' || action === 'close' ? Object.freeze([...(request.minimums ?? [])]) : null;
      if (fraction && (fraction.length !== 2 || fraction.some(v => {uint(v,128,true);return false;}) || fraction[0] >= fraction[1])) throw new Error('Use Close for a full withdrawal; partial withdrawal must be greater than 0% and less than 100%.');
      if (minimums && minimums.length !== 2) throw new Error('Enter both minimum token payouts.');
      minimums?.forEach(v=>uint(v,256));
      const recipient = action === 'transfer' ? getAddress(request.recipient ?? '') : null;
      if (recipient && (recipient === zeroAddress || same(recipient,ownerAddress))) throw new Error('Enter another nonzero NFT recipient.');
      const before = await readPosition(id);
      if(recipient)await requireEoaRecipient(recipient,before.block);
      if (before.context !== expected || before.status === 4n || (action === 'withdraw' && before.status !== 1n) ||
          (action === 'activate' && before.status !== 3n) || (action === 'resume' && before.status !== 2n)) throw new Error('Position context or action status changed. Refresh this position.');
      const review = Object.freeze({snapshot:before,action,recipient,fraction:fraction as readonly [bigint,bigint]|null,minimums:minimums as readonly [bigint,bigint]|null});
      if (await request.confirm(review) !== true) {await guard();return null;}
      await guard();
      const reviewed=await readPosition(id);
      if (reviewed.context !== expected) throw new Error('Position changed during review.');
      if(recipient)await requireEoaRecipient(recipient,reviewed.block);
      let data:string;
      if (recipient) data = nftAbi.encodeFunctionData('safeTransferFrom',[ownerAddress,recipient,id]);
      else {
        const selector = abi.getFunction('managePoolPosition')!.selector;
        const encryptedMinimums = [];
        for (const value of minimums ?? []) { await guard();encryptedMinimums.push(await encryptPrivateUint256Input(signer,value,candidate.core,selector));await guard(); }
        const encryptedFraction = [];
        for (const value of fraction ?? []) { await guard();encryptedFraction.push(await encryptPrivateUint128Input(signer,value,candidate.core,selector));await guard(); }
        data = abi.encodeFunctionData('managePoolPosition',[id,expected,currentPoolActionId(action as Exclude<CurrentPoolOwnerAction,'transfer'>),
          minimums ? encodeCurrentPoolExit(fraction ? encryptedFraction : null,encryptedMinimums) : '0x']);
      }
      const assertBeforeSend = async () => {await guard();const current=await readPosition(id);
        if (current.context !== expected) throw new Error('Position authority or context changed before signing.');
        if(recipient)await requireEoaRecipient(recipient,current.block);};
      const readResult = async (hash:string) => {
        await guard();
        const [tx,receipt] = await Promise.all([readProvider.getTransaction(hash),readProvider.getTransactionReceipt(hash)]);
        await guard(); if (!tx || !receipt) return null;
        if (!same(tx.hash,hash) || !same(receipt.hash,hash) || tx.chainId !== chainId || !same(tx.from,ownerAddress) || !same(receipt.from,ownerAddress) ||
            !same(tx.to,recipient ? nft : candidate.core) || !same(receipt.to,tx.to!) || tx.value !== 0n || tx.data !== data || receipt.status !== 1 ||
            tx.blockNumber !== receipt.blockNumber || !same(tx.blockHash,receipt.blockHash) || BigInt(receipt.blockNumber) < before.block.number) throw new Error('Position result differs from its confirmed transaction.');
        const block = Object.freeze({number:BigInt(receipt.blockNumber),hash:receipt.blockHash});await checkGraph(block);
        if (recipient) {
          await requireEoaRecipient(recipient,block);
          decodeCurrentPoolNftTransfer(receipt.logs,nft,ownerAddress,recipient,id);
          const observedOwner = (await call(nftAbi,nft,'ownerOf',[id],block))[0];
          const state = (await call(abi,candidate.core,'poolPublicState',[id],block))[0];
          if (!same(observedOwner,recipient) || state.status !== 3n || state.ownershipRevision !== before.ownershipRevision+1n ||
              state.positionRevision !== before.positionRevision+1n || state.lifecycleRevision !== before.lifecycleRevision+1n) throw new Error('NFT transfer did not advance the private claim authority.');
          return Object.freeze({action,positionId:id,recipient,transactionHash:hash,block,readyToSign:false as const});
        }
        const after = await readAt(id,block,action === 'close');
        if (after.positionRevision !== before.positionRevision+1n || after.ownershipRevision !== before.ownershipRevision ||
            after.lifecycleRevision !== before.lifecycleRevision + (action === 'withdraw' ? 0n : 1n) ||
            after.status !== (action === 'close' ? 4n : action === 'activate' ? 2n : 1n)) throw new Error('Position result has incorrect status or revision.');
        const payouts:bigint[]=[];
        if (minimums) {
          for (const [address] of poolTokens) {
            const logs=receipt.logs.filter(log=>same(log.address,address) && log.topics[0]===transfer.getEvent('Transfer')!.topicHash);
            const credits=logs.map(log=>{const parsed=transfer.parseLog({topics:[...log.topics],data:log.data})!;
              const encoded=transfer.encodeEventLog(parsed.fragment,parsed.args);
              if (!same(encoded.data,log.data) || encoded.topics.length!==log.topics.length || encoded.topics.some((topic,i)=>!same(topic,log.topics[i]))) throw new Error('Non-canonical private payout.');
              return parsed.args;}).filter(a=>same(a.from,candidate.core)&&same(a.to,ownerAddress));
            if (credits.length!==1) throw new Error('Position payout event is missing or duplicated.');
            payouts.push(decryptPrivateUint256Output(signer,credits[0].receiverValue));await guard();
          }
          if (payouts.some((v,i)=>v<minimums[i])) throw new Error('Position payout is below its confirmed minimum.');
          if (action === 'close') {
            decodeCurrentPoolNftTransfer(receipt.logs,nft,ownerAddress,zeroAddress,id);
            if (!after.amounts || after.amounts.shares!==0n || after.amounts.amount0!==payouts[0] || after.amounts.amount1!==payouts[1]) throw new Error('Closed claim differs from private payouts.');
          } else if (!before.amounts || !after.amounts || after.amounts.shares!==before.amounts.shares-before.amounts.shares*fraction![0]/fraction![1]) throw new Error('Withdrawal shares differ from the confirmed fraction.');
        }
        await guard();return Object.freeze({action,positionId:id,transactionHash:hash,block,payouts:Object.freeze(payouts),snapshot:after,
          status:'owner-action-verified' as const,readyToSign:false as const});
      };
      const prepared=Object.freeze({chainId,from:ownerAddress,to:recipient?nft:candidate.core,value:0n,data,
        graph:candidate.graph,packageSha256:candidate.packageSha256,positionId:id,action,recipient,
        assertCurrent:guard,assertBeforeSend,readResult,readyToSign:false as const});preparedSessions.set(prepared,signer);return prepared;
    }});
  }
});
export type CurrentPoolPreparedPositionAction = NonNullable<Awaited<ReturnType<Awaited<ReturnType<typeof issueCurrentDexPoolPositionCapability>>['prepareAction']>>>;
export type CurrentPoolPreparedSnapshot = NonNullable<Awaited<ReturnType<Awaited<ReturnType<typeof issueCurrentDexPoolPositionCapability>>['prepareSnapshot']>>>;
export type CurrentPoolPreparedExitPreview = NonNullable<Awaited<ReturnType<Awaited<ReturnType<typeof issueCurrentDexPoolPositionCapability>>['prepareExitPreview']>>>;
export type CurrentPoolPreparedRecoveryClaim = NonNullable<Awaited<ReturnType<Awaited<ReturnType<typeof issueCurrentDexPoolPositionCapability>>['prepareRecoveryClaim']>>>;

