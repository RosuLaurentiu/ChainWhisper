import { Interface, getAddress, keccak256, toQuantity } from '@coti-io/coti-ethers';
import { CW233_BUILD_2_GRAPH, type CurrentCheapDexCandidate } from './dexV2Deployment';

const abi = new Interface(['function hasPendingLimitRecovery(address token) view returns (bool)']);
const isQuantity = (value: unknown): value is string => typeof value === 'string' && /^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(value);
const isHash = (value: unknown): value is string => typeof value === 'string' && /^0x[0-9a-f]{64}$/i.test(value);

export const readCurrentLimitRecovery = async ({ candidate, owner, guard, rpc }: {
  candidate: Pick<CurrentCheapDexCandidate, 'graph' | 'chainId' | 'genesisHash' | 'attestationBlock' | 'core' | 'tokens' | 'runtimes'>;
  owner: string;
  guard: () => Promise<void>;
  rpc: (method: string, params: unknown[]) => Promise<unknown>;
}) => {
  if (candidate.graph !== CW233_BUILD_2_GRAPH) throw new Error('Limit recovery is unavailable for this DEX graph.');
  const from = getAddress(owner).toLowerCase(), to = getAddress(candidate.core).toLowerCase();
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
  const block = await readBlock('latest');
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
  for (const [address] of candidate.tokens) {
    const token = getAddress(address).toLowerCase();
    const data = abi.encodeFunctionData('hasPendingLimitRecovery', [token]);
    const raw = await request('eth_call', [{ from, to, data }, pinned]);
    if (raw === abi.encodeFunctionResult('hasPendingLimitRecovery', [true])) pendingTokens.push(token);
    else if (raw !== abi.encodeFunctionResult('hasPendingLimitRecovery', [false])) throw new Error('Invalid Limit recovery flag.');
  }
  if ((await readBlock(toQuantity(block.number))).hash !== block.hash) throw new Error('Limit recovery canonical block changed.');
  await checkChain();
  return Object.freeze({ owner: from, graph: candidate.graph, block: Object.freeze(block), pendingTokens: Object.freeze(pendingTokens), readyToSign: false as const });
};
