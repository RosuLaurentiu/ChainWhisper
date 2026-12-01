import { Interface, getAddress, keccak256, toQuantity } from '@coti-io/coti-ethers';
import { CW233_BUILD_2_GRAPH, type CurrentCheapDexCandidate } from './dexV2Deployment';
import { CurrentLimitProofMismatch } from './currentDexLimit';
import { decodeCurrentPoolNftTransfer } from './currentDexPoolPosition';
import { currentDexOwnerTransferAbi } from './currentDexOwnerTokenProof';
import type { PrivateUint256Output } from './privateUint256';
import { resolvePreparedDexScope } from './currentDexPreparedScope';

export const currentLimitRecoveryAbi = new Interface([
  'function hasPendingLimitRecovery(address token) view returns (bool)',
  'function queueLimitRecovery(uint256 positionId,bool closing)',
  'function claimLimitRecovery(address token)',
  'event LimitRecoveryQueued(uint256 indexed positionId,bool closed)',
  'event LimitRecoveryClaimed(address indexed owner,address indexed token)',
]);
const abi = currentLimitRecoveryAbi;
type RecoveryCandidate = Pick<CurrentCheapDexCandidate, 'graph' | 'chainId' | 'genesisHash' | 'attestationBlock' | 'core' | 'tokens' | 'runtimes'>;
type RecoveryScope = Pick<RecoveryCandidate, 'graph' | 'tokens'>;
type Block = Readonly<{number: bigint; hash: string}>;
export type CurrentLimitRecoveryAction = Readonly<{kind: 'queue'; positionId: bigint; closing: boolean}> |
  Readonly<{kind: 'claim'; token: string}>;
// Diagnostic ceilings. Admit each action only after the exact native recovery run passes.
export const CURRENT_LIMIT_RECOVERY_GAS_CAPS = Object.freeze({queue: 30_000_000n, claim: 5_000_000n});
const nativeRecoveryEvidence = Object.freeze({close: false, proceeds: false, claim: false});
export const currentLimitRecoveryNativeAdmission = (graph: string,
  action: {kind: 'claim'} | {kind: 'queue'; closing: boolean}): boolean =>
  graph === CW233_BUILD_2_GRAPH && nativeRecoveryEvidence[action.kind==='claim' ? 'claim' : action.closing ? 'close' : 'proceeds'];
export const assertCurrentLimitRecoveryNativeAdmission = (candidate: CurrentCheapDexCandidate, action: CurrentLimitRecoveryAction) => {
  resolvePreparedDexScope(candidate);
  if (!currentLimitRecoveryNativeAdmission(candidate.graph, action))
    throw new Error('Limit recovery awaits exact native Testnet verification.');
};
export const isCurrentLimitRecoveryCall = (data: string) => ['queueLimitRecovery','claimLimitRecovery']
  .some(method=>abi.getFunction(method)!.selector === data.slice(0,10).toLowerCase());
const isQuantity = (value: unknown): value is string => typeof value === 'string' && /^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(value);
const isHash = (value: unknown): value is string => typeof value === 'string' && /^0x[0-9a-f]{64}$/i.test(value);
const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();
const selectedToken = (candidate: RecoveryScope, address: string) => {
  const token = getAddress(address).toLowerCase();
  if (!candidate.tokens.some(([known]) => same(known, token))) throw new Error('Limit recovery needs an admitted token.');
  return token;
};
const assertRecoveryGraph = (graph: string) => {
  if (graph !== CW233_BUILD_2_GRAPH) throw new Error('Limit recovery is unavailable for this DEX graph.');
};

export const encodeCurrentLimitRecovery = (candidate: RecoveryScope, action: CurrentLimitRecoveryAction) => {
  assertRecoveryGraph(candidate.graph);
  if (action.kind === 'claim') return abi.encodeFunctionData('claimLimitRecovery', [selectedToken(candidate, action.token)]);
  if (action.kind !== 'queue' || typeof action.positionId !== 'bigint' || action.positionId < 8n ||
      action.positionId >= 1n << 256n || typeof action.closing !== 'boolean') throw new Error('Invalid Limit recovery position or action.');
  return abi.encodeFunctionData('queueLimitRecovery', [action.positionId, action.closing]);
};

export const decodeCurrentLimitRecovery = (candidate: RecoveryScope, data: string): CurrentLimitRecoveryAction => {
  assertRecoveryGraph(candidate.graph);
  const call = abi.parseTransaction({data});
  const action = call?.name === 'queueLimitRecovery' ? {kind: 'queue' as const, positionId: call.args[0] as bigint, closing: call.args[1] as boolean} :
    call?.name === 'claimLimitRecovery' ? {kind: 'claim' as const, token: call.args[0].toLowerCase() as string} : null;
  if (!action || !same(encodeCurrentLimitRecovery(candidate, action), data)) throw new Error('Non-canonical Limit recovery call.');
  return Object.freeze(action);
};

type ReceiptLog = Readonly<{address: string; topics: readonly string[]; data: string}>;
const verifyLog = (host: Interface, log: ReceiptLog, event: string) => {
  const parsed = host.parseLog({data: log.data, topics: [...log.topics]});
  if (!parsed || parsed.name !== event) throw new CurrentLimitProofMismatch('Limit recovery receipt event changed.');
  const encoded = host.encodeEventLog(parsed.fragment, parsed.args);
  if (!same(encoded.data, log.data) || encoded.topics.length !== log.topics.length ||
      encoded.topics.some((topic, index) => !same(topic, log.topics[index]))) throw new CurrentLimitProofMismatch('Non-canonical Limit recovery event.');
  return parsed.args;
};

export const verifyCurrentLimitRecoveryLogs = ({candidate, owner, nft, action, logs, decrypt}: {
  candidate: RecoveryScope & {core: string}; owner: string; nft: string; action: CurrentLimitRecoveryAction; logs: readonly ReceiptLog[];
  decrypt: (cipher: PrivateUint256Output) => bigint;
}) => {
  assertRecoveryGraph(candidate.graph);
  const coreLogs = logs.filter(log => same(log.address, candidate.core));
  const tokenLogs = logs.filter(log => candidate.tokens.some(([address]) => same(log.address, address)));
  const nftLogs = logs.filter(log => same(log.address, nft));
  if (coreLogs.length !== 1) throw new CurrentLimitProofMismatch('Limit recovery needs one Core event.');
  if (action.kind === 'queue') {
    const queued = verifyLog(abi, coreLogs[0], 'LimitRecoveryQueued');
    if (queued.positionId !== action.positionId || queued.closed !== action.closing) throw new CurrentLimitProofMismatch('Limit recovery queue position or action changed.');
    if (tokenLogs.length) throw new CurrentLimitProofMismatch('Limit recovery queue has unexpected token movement.');
    if (nftLogs.length !== Number(action.closing)) throw new CurrentLimitProofMismatch('Unexpected Limit recovery NFT activity.');
    if (action.closing) decodeCurrentPoolNftTransfer(nftLogs, nft, owner, '0x0000000000000000000000000000000000000000', action.positionId);
    return null;
  }
  const token = selectedToken(candidate, action.token);
  const claimed = verifyLog(abi, coreLogs[0], 'LimitRecoveryClaimed');
  if (!same(claimed.owner, owner) || !same(claimed.token, token)) throw new CurrentLimitProofMismatch('Limit recovery event owner or token changed.');
  if (nftLogs.length || tokenLogs.length !== 1 || !same(tokenLogs[0].address, token))
    throw new CurrentLimitProofMismatch('Limit recovery receipt must move only the selected token.');
  const payout = verifyLog(currentDexOwnerTransferAbi, tokenLogs[0], 'Transfer');
  if (!same(payout.from, candidate.core) || !same(payout.to, owner)) throw new CurrentLimitProofMismatch('Limit recovery credit recipient or Core changed.');
  const amount = decrypt(payout.receiverValue);
  if (typeof amount !== 'bigint' || amount < 0n || amount >= 1n << 256n) throw new CurrentLimitProofMismatch('Invalid Limit recovery credit amount.');
  return amount;
};

export const readCurrentLimitRecovery = async ({ candidate, owner, guard, rpc, at, onlyToken }: {
  candidate: RecoveryCandidate; owner: string; at?: Block; onlyToken?: string;
  guard: () => Promise<void>;
  rpc: (method: string, params: unknown[]) => Promise<unknown>;
}) => {
  assertRecoveryGraph(candidate.graph);
  const from = getAddress(owner).toLowerCase(), to = getAddress(candidate.core).toLowerCase();
  const tokens = (onlyToken === undefined ? candidate.tokens.map(([token]) => token) : [onlyToken]).map(address => selectedToken(candidate, address));
  const core = candidate.runtimes.find(([name, address]) => name === 'ChainWhisperDexCore' && address.toLowerCase() === to);
  if (!core || !isHash(core[2]) || BigInt(from) === 0n) throw new Error('The Limit recovery owner or Core binding is invalid.');
  const request = async (method: string, params: unknown[]) => {
    await guard();
    const result = await rpc(method, params);
    await guard();
    return result;
  };
  const readBlock = async (tag: string) => {
    const raw = await request('eth_getBlockByNumber', [tag, false]) as { number?: unknown; hash?: unknown } | null;
    if (!raw || !isQuantity(raw.number) || !isHash(raw.hash) || (tag !== 'latest' && BigInt(raw.number) !== BigInt(tag))) {
      throw new Error('Limit recovery block is unavailable.');
    }
    return { number: BigInt(raw.number), hash: raw.hash.toLowerCase() };
  };
  const checkChain = async () => {
    const chain = await request('eth_chainId', []);
    if (!isQuantity(chain) || BigInt(chain) !== BigInt(candidate.chainId)) throw new Error('Limit recovery chain changed.');
  };
  await checkChain();
  const block = await readBlock(at ? toQuantity(at.number) : 'latest');
  if (at && !same(block.hash, at.hash)) throw new Error('Limit recovery canonical block changed.');
  const origin = BigInt(candidate.attestationBlock.number);
  if (block.number < origin || (await readBlock('0x0')).hash !== candidate.genesisHash ||
      (await readBlock(toQuantity(origin))).hash !== candidate.attestationBlock.hash) throw new Error('Limit recovery candidate anchors changed.');
  const pinned = { blockHash: block.hash, requireCanonical: true };
  const code = await request('eth_getCode', [to, pinned]);
  if (typeof code !== 'string' || !/^0x(?:[0-9a-f]{2})+$/i.test(code) || keccak256(code) !== core[2]) {
    throw new Error('Limit recovery Core runtime changed.');
  }
  // Pending flags live in Core. Reading one does not contact either token or check NFT ownership.
  const pendingTokens: string[] = [];
  for (const token of tokens) {
    const data = abi.encodeFunctionData('hasPendingLimitRecovery', [token]);
    const raw = await request('eth_call', [{ from, to, data }, pinned]);
    if (raw === abi.encodeFunctionResult('hasPendingLimitRecovery', [true])) pendingTokens.push(token);
    else if (raw !== abi.encodeFunctionResult('hasPendingLimitRecovery', [false])) throw new Error('Invalid Limit recovery flag.');
  }
  if ((await readBlock(toQuantity(block.number))).hash !== block.hash) throw new Error('Limit recovery canonical block changed.');
  await checkChain();
  return Object.freeze({ owner: from, graph: candidate.graph, block: Object.freeze(block), pendingTokens: Object.freeze(pendingTokens), readyToSign: false as const });
};
