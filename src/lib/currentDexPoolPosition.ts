import { AbiCoder, Interface, getAddress, keccak256, toBeHex } from '@coti-io/coti-ethers';
import { CW233_BUILD_2_GRAPH } from './dexV2Deployment';
import { CurrentPoolProofMismatch } from './currentDexPoolProofError';
export const CURRENT_POOL_POSITION_ABI = [
  'function poolPublicState(uint256) view returns ((uint8 status,uint256 sourceId,uint256 bucket0Id,uint256 bucket1Id,uint256 positionRevision,uint256 ownershipRevision,uint256 lifecycleRevision,uint256 termsRevision,bytes32 context))',
  'function poolSnapshot(uint256) returns (bytes32,((uint256 ciphertextHigh,uint256 ciphertextLow) ciphertext,(uint256 ciphertextHigh,uint256 ciphertextLow) userCiphertext)[10])',
  'function managePoolPosition(uint256,bytes32,uint8,bytes)',
  'event PoolPositionChanged(uint256 indexed positionId,uint8 action,uint256 positionRevision)'
] as const;
const CURRENT_POOL_NFT_ABI = ['function ownerOf(uint256) view returns(address)',
  'function balanceOf(address) view returns(uint256)', 'function getApproved(uint256) view returns(address)',
  'function safeTransferFrom(address,address,uint256)', 'event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)'] as const;
export const currentPoolPositionAbi = new Interface(CURRENT_POOL_POSITION_ABI);
export const currentPoolNftAbi = new Interface(CURRENT_POOL_NFT_ABI);
// The signed snapshot call and its Core event (calldata and log shape only).
export const currentPoolSnapshotAbi = new Interface([
  'function poolSnapshot(uint256)',
  'event PoolSnapshotRefreshed(uint256 indexed positionId,bytes32 context,(uint256 ciphertextHigh,uint256 ciphertextLow)[10] userValues)'
]);
export const usesClosedPoolRecoveryLayout = (graph: string) => graph === CW233_BUILD_2_GRAPH;

type ClosedPoolRecoveryRead = Readonly<{
  graph: string;
  core: string;
  owner: string;
  marketId: string;
  positionId: bigint;
  blockHash: string;
  guard: () => Promise<void>;
  rpc: (method: 'eth_getStorageAt', params: [string, string, {blockHash: string; requireCanonical: true}]) => Promise<unknown>;
}>;

export async function readCurrentClosedPoolRecovery({
  graph, core, owner, marketId, positionId, blockHash, guard, rpc,
}: ClosedPoolRecoveryRead) {
  if (!usesClosedPoolRecoveryLayout(graph)) throw new Error('Unsupported Pool recovery layout.');
  if (!/^0x[0-9a-f]{64}$/i.test(marketId) || !/^0x[0-9a-f]{64}$/i.test(blockHash) ||
      positionId < 8n || positionId >= 1n << 256n) throw new Error('Invalid closed Pool recovery identity.');

  // CW-233 Build 2 Core layout: _marketState at 1, Pool positions at market slot + 15.
  const coder = AbiCoder.defaultAbiCoder();
  const market = BigInt(keccak256(coder.encode(['bytes32', 'uint256'], [marketId, 1n])));
  const position = BigInt(keccak256(coder.encode(['uint256', 'uint256'], [positionId, BigInt.asUintN(256, market + 15n)])));
  const word = async (offset: bigint) => {
    await guard();
    const raw = await rpc('eth_getStorageAt', [core, toBeHex(BigInt.asUintN(256, position + offset), 32), {blockHash, requireCanonical: true}]);
    await guard();
    if (typeof raw !== 'string' || !/^0x[0-9a-f]{64}$/i.test(raw)) throw new Error('Malformed Pool recovery storage.');
    return BigInt(raw);
  };

  const closedOwner = await word(12n);
  if (closedOwner === 0n || closedOwner !== BigInt(getAddress(owner))) {
    throw new Error('The connected wallet is not the closed Pool owner.');
  }
  const claims = await word(64n);
  if (claims > 3n) throw new Error('Invalid Pool recovery claim flags.');
  return Object.freeze([(claims & 1n) !== 0n, (claims & 2n) !== 0n] as const);
}

const CURRENT_POOL_OWNER_GAS_CAP = 30_000_000n;
const small = 'tuple(uint256 ciphertext,bytes signature)', wide = 'tuple(tuple(uint256 ciphertextHigh,uint256 ciphertextLow) ciphertext,bytes signature)';
export const encodeCurrentPoolExit = (fraction: unknown[] | null, minimums: unknown[]) => AbiCoder.defaultAbiCoder().encode(
  fraction ? [`${small}[2]`, `${wide}[2]`] : [`${wide}[2]`], fraction ? [fraction, minimums] : [minimums]);
export const assertCurrentPoolEscrowCloseInputs = (data: string) => {
  try {
    const [minimums] = AbiCoder.defaultAbiCoder().decode([`${wide}[2]`], data);
    if (encodeCurrentPoolExit(null, minimums) === data.toLowerCase() &&
        minimums.every((input: {signature: string}) => /^0x[0-9a-f]{130}$/i.test(input.signature))) return;
  } catch { /* Do not include private input data in the error. */ }
  throw new Error('Invalid Pool close-to-escrow input.');
};
export const checkCurrentPoolPositionValues = (values: bigint[]) => {
  if (values.length !== 10 || values.some(value => typeof value !== 'bigint' || value < 0n || value >= 1n << 128n) ||
      values.slice(4, 9).some(value => value !== 0n) || values[9] >= 7n || values[2] > values[3]) {
    throw new CurrentPoolProofMismatch('Invalid private shared-Pool claim.');
  }
  return Object.freeze({ amount0: values[0], amount1: values[1], shares: values[2], totalShares: values[3], classId: values[9] });
};
export const currentPoolClaimActions = ['claim-token0', 'claim-token1'] as const;
export type CurrentPoolClaimAction = typeof currentPoolClaimActions[number];
export const isCurrentPoolClaimAction = (action: string): action is CurrentPoolClaimAction =>
  action === currentPoolClaimActions[0] || action === currentPoolClaimActions[1];
export type CurrentPoolOwnerAction = 'withdraw' | 'close' | 'close-to-escrow' | 'activate' | 'resume' | 'transfer' | CurrentPoolClaimAction;
// Frozen 04ea/c7a EOA trial: app-owner-proof/ROOT_NATIVE_CHECKPOINT.md.
// These diagnostic limits are not measured gas or production certification.
export const currentPoolOwnerGasCap = (action: CurrentPoolOwnerAction) => {
  const limits = { withdraw: 100_000_000n, transfer: 10_000_000n,
    activate: CURRENT_POOL_OWNER_GAS_CAP, resume: CURRENT_POOL_OWNER_GAS_CAP, close: CURRENT_POOL_OWNER_GAS_CAP,
    'close-to-escrow': CURRENT_POOL_OWNER_GAS_CAP, 'claim-token0': 5_000_000n, 'claim-token1': 5_000_000n };
  if (!Object.prototype.hasOwnProperty.call(limits, action)) throw new Error('Unknown Pool owner action.');
  return limits[action];
};
export const currentPoolActionId = (action: Exclude<CurrentPoolOwnerAction, 'transfer'>) => ({
  withdraw: 1n, close: 7n, activate: 6n, resume: 5n, 'close-to-escrow': 13n, 'claim-token0': 14n, 'claim-token1': 15n,
})[action];
export const decodeCurrentPoolNftTransfer = (logs: readonly {address:string;topics:readonly string[];data:string}[],
  nft: string, from: string, to: string, id: bigint) => {
  const matches = logs.filter(log => log.address.toLowerCase() === nft.toLowerCase() &&
    log.topics[0]?.toLowerCase() === currentPoolNftAbi.getEvent('Transfer')!.topicHash.toLowerCase()).map(log => {
    const parsed = currentPoolNftAbi.parseLog({topics:[...log.topics],data:log.data})!;
    const encoded = currentPoolNftAbi.encodeEventLog(parsed.fragment,parsed.args);
    if (encoded.data.toLowerCase() !== log.data.toLowerCase() || encoded.topics.length !== log.topics.length ||
        encoded.topics.some((topic,i)=>topic.toLowerCase() !== log.topics[i].toLowerCase())) throw new Error('Non-canonical position NFT event.');
    return parsed.args;
  });
  if (matches.length !== 1 || getAddress(matches[0].from) !== getAddress(from) || getAddress(matches[0].to) !== getAddress(to) || matches[0].tokenId !== id) {
    throw new Error('Position NFT transfer differs from the confirmed action.');
  }
};
