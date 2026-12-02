import { Interface, keccak256 } from '@coti-io/coti-ethers';
import { describe, expect, it, vi } from 'vitest';
import { CW233_BUILD_2_GRAPH } from './dexV2Deployment';
import { usesPackedLimitInputs } from './currentDexLimit';
import { currentLimitRecoveryAbi, currentLimitRecoveryNativeAdmission, decodeCurrentLimitRecovery, encodeCurrentLimitRecovery, readCurrentLimitRecovery, verifyCurrentLimitRecoveryLogs } from './currentDexLimitRecovery';
import { currentPoolNftAbi } from './currentDexPoolPosition';
import { currentDexOwnerTransferAbi } from './currentDexOwnerTokenProof';

const graph = 'ce0ed1021eb174ff07e651564200ae5962ea1c449ac0293cbbadb0aceba086c5';
const address = (byte: string) => `0x${byte.repeat(20)}`;
const hash = (byte: string) => `0x${byte.repeat(32)}`;
const owner = address('11'), core = address('22'), a = address('33'), b = address('44');
const nft = address('55'), outsider = address('66');
const code = '0x60006000';
const api = new Interface(['function hasPendingLimitRecovery(address token) view returns (bool)']);
const hashes = { '0x0': hash('89'), '0x5': hash('90'), '0xa': hash('ab') };

const fixture = () => {
  const pending = new Set([a, b]), guard = vi.fn(async () => {});
  const candidate = {
    graph, chainId: '7082400', core, genesisHash: hashes['0x0'], attestationBlock: { number: '5', hash: hashes['0x5'] },
    tokens: [[a, hash('45')], [b, hash('46')]], runtimes: [['ChainWhisperDexCore', core, keccak256(code)]]
  } as unknown as Parameters<typeof readCurrentLimitRecovery>[0]['candidate'];
  const rpc = vi.fn(async (method: string, params: unknown[]) => {
    switch (method) {
      case 'eth_chainId': return '0x6c11a0';
      case 'eth_getBlockByNumber': {
        const number = params[0] === 'latest' ? '0xa' : params[0] as keyof typeof hashes;
        return { number, hash: hashes[number] };
      }
      case 'eth_getCode': return code;
      case 'eth_call': {
        const data = (params[0] as { data: string }).data;
        const token = api.decodeFunctionData('hasPendingLimitRecovery', data)[0].toLowerCase();
        return api.encodeFunctionResult('hasPendingLimitRecovery', [pending.has(token)]);
      }
      default: throw new Error(`Unexpected recovery RPC ${method}`);
    }
  });
  return { input: { candidate, owner, guard, rpc }, pending };
};

describe('CW-233 Limit recovery discovery', () => {
  it('uses the exact graph and keeps its deployed packed Limit input profile', () => {
    expect(CW233_BUILD_2_GRAPH).toBe(graph);
    expect(usesPackedLimitInputs({ graph })).toBe(true);
  });

  it('admits closing, open proceeds and independent claims on the exact native release', () => {
    expect(currentLimitRecoveryNativeAdmission(graph, {kind: 'queue', closing: true})).toBe(true);
    expect(currentLimitRecoveryNativeAdmission(graph, {kind: 'claim'})).toBe(true);
    expect(currentLimitRecoveryNativeAdmission(graph, {kind: 'queue', closing: false})).toBe(true);
    expect(currentLimitRecoveryNativeAdmission('predecessor', {kind: 'queue', closing: false})).toBe(false);
    expect(currentLimitRecoveryNativeAdmission('predecessor', {kind: 'claim'})).toBe(false);
  });

  it('reads owner-token flags on the verified Core without calling either token or requiring a position', async () => {
    const f = fixture();
    await expect(readCurrentLimitRecovery(f.input)).resolves.toMatchObject({ pendingTokens: [a, b], readyToSign: false });
    expect(f.input.rpc.mock.calls.filter(([method]) => method === 'eth_getCode')).toEqual([
      ['eth_getCode', [core, { blockHash: hashes['0xa'], requireCanonical: true }]]
    ]);
    expect(f.input.rpc.mock.calls.filter(([method]) => method === 'eth_call')).toEqual([a, b].map(token => ['eth_call', [
      { from: owner, to: core, data: api.encodeFunctionData('hasPendingLimitRecovery', [token]) },
      { blockHash: hashes['0xa'], requireCanonical: true }
    ]]));
    f.pending.delete(a);
    await expect(readCurrentLimitRecovery(f.input)).resolves.toMatchObject({ pendingTokens: [b] });
  });

  it('rejects another graph before RPC and rejects a replaced canonical block after reading', async () => {
    const f = fixture();
    await expect(readCurrentLimitRecovery({ ...f.input, candidate: { ...f.input.candidate, graph: 'old' } }))
      .rejects.toThrow(/graph/i);
    expect(f.input.rpc).not.toHaveBeenCalled();
    const original = f.input.rpc.getMockImplementation()!;
    f.input.rpc.mockImplementation((method, params) => method === 'eth_getBlockByNumber' && params[0] === '0xa'
      ? Promise.resolve({ number: '0xa', hash: hash('42') }) : original(method, params));
    await expect(readCurrentLimitRecovery(f.input)).rejects.toThrow(/canonical block/i);
  });

  it('pins a historical recovery read and checks only the requested token', async () => {
    const f = fixture();
    const at = {number: 10n, hash: hashes['0xa']};
    await expect(readCurrentLimitRecovery({...f.input, at, onlyToken: b})).resolves.toMatchObject({block: at, pendingTokens: [b]});
    expect(f.input.rpc.mock.calls.filter(([method])=>method==='eth_call')).toEqual([['eth_call', [
      {from: owner, to: core, data: api.encodeFunctionData('hasPendingLimitRecovery', [b])},
      {blockHash: at.hash, requireCanonical: true},
    ]]]);
    f.input.rpc.mockClear();
    await expect(readCurrentLimitRecovery({...f.input, onlyToken: outsider})).rejects.toThrow('admitted token');
    expect(f.input.rpc).not.toHaveBeenCalled();
  });
});

describe('CW-233 Limit recovery calls and canonical receipt logs', () => {
  const {candidate} = fixture().input;
  const queue = {kind: 'queue', positionId: 43n, closing: true} as const;
  const claim = {kind: 'claim', token: a} as const;
  const queued = {address: core, ...new Interface(['event LimitRecoveryQueued(uint256 indexed positionId,bool closed)'])
    .encodeEventLog('LimitRecoveryQueued', [queue.positionId, true])};
  const burn = {address: nft, ...currentPoolNftAbi.encodeEventLog('Transfer', [owner, address('00'), queue.positionId])};
  const claimed = {address: core, ...new Interface(['event LimitRecoveryClaimed(address indexed owner,address indexed token)'])
    .encodeEventLog('LimitRecoveryClaimed', [owner, a])};
  const credit = {address: a, ...currentDexOwnerTransferAbi.encodeEventLog('Transfer', [core, owner, [1n, 7n], [1n, 7n]])};
  const decrypt = vi.fn(() => 7n);

  it('round-trips the exact queue and one-token claim and denies old graphs, unknown tokens and trailing input', () => {
    const queued = encodeCurrentLimitRecovery(candidate, queue), claimed = encodeCurrentLimitRecovery(candidate, claim);
    expect(queued).toBe(currentLimitRecoveryAbi.encodeFunctionData('queueLimitRecovery', [43n, true]));
    expect(claimed).toBe(currentLimitRecoveryAbi.encodeFunctionData('claimLimitRecovery', [a]));
    expect(decodeCurrentLimitRecovery(candidate, queued)).toEqual(queue);
    expect(decodeCurrentLimitRecovery(candidate, claimed)).toEqual(claim);
    expect(() => decodeCurrentLimitRecovery(candidate, `${queued}00`)).toThrow('Non-canonical');
    expect(() => encodeCurrentLimitRecovery(candidate, {...claim, token: outsider})).toThrow('admitted token');
    expect(() => encodeCurrentLimitRecovery({...candidate, graph: 'old'}, queue)).toThrow('graph');
  });

  it('proves a closing queue from its Core event and NFT burn with no token movement', () => {
    expect(verifyCurrentLimitRecoveryLogs({candidate, owner, nft, action: queue, logs: [queued, burn], decrypt})).toBeNull();
    expect(() => verifyCurrentLimitRecoveryLogs({candidate, owner, nft, action: queue, logs: [queued, burn, credit], decrypt}))
      .toThrow('token movement');
    expect(() => verifyCurrentLimitRecoveryLogs({candidate, owner, nft, action: queue, logs: [queued], decrypt})).toThrow('NFT');
  });

  it('proves the owner credit for one token and rejects extra movement or a different recipient', () => {
    expect(verifyCurrentLimitRecoveryLogs({candidate, owner, nft, action: claim, logs: [credit, claimed], decrypt})).toBe(7n);
    expect(() => verifyCurrentLimitRecoveryLogs({candidate, owner, nft, action: claim, logs: [credit, claimed, {...credit, address: b}], decrypt}))
      .toThrow('selected token');
    const diverted = {address: a, ...currentDexOwnerTransferAbi.encodeEventLog('Transfer', [core, outsider, [1n, 7n], [1n, 7n]])};
    expect(() => verifyCurrentLimitRecoveryLogs({candidate, owner, nft, action: claim, logs: [diverted, claimed], decrypt})).toThrow('recipient');
  });
});
