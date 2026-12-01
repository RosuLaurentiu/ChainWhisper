import { AbiCoder, keccak256, toBeHex } from '@coti-io/coti-ethers';
import { describe, expect, it, vi } from 'vitest';
import { readCurrentClosedPoolRecovery } from './currentDexPoolPosition';

const graph = 'ce0ed1021eb174ff07e651564200ae5962ea1c449ac0293cbbadb0aceba086c5';
const core = toBeHex(1, 20);
const owner = toBeHex(2, 20);
const marketId = toBeHex(3, 32);
const blockHash = toBeHex(4, 32);
const positionId = 8n;
const coder = AbiCoder.defaultAbiCoder();
const marketRoot = BigInt(keccak256(coder.encode(['bytes32', 'uint256'], [marketId, 1n])));
const positionRoot = BigInt(keccak256(coder.encode(['uint256', 'uint256'], [positionId, marketRoot + 15n])));
const ownerSlot = toBeHex(positionRoot + 12n, 32);
const claimsSlot = toBeHex(positionRoot + 64n, 32);

function fixture(mask = 2n, closingOwner = BigInt(owner)) {
  const values = new Map([[ownerSlot, toBeHex(closingOwner, 32)], [claimsSlot, toBeHex(mask, 32)]]);
  const rpc = vi.fn(async (_method: string, params: readonly unknown[]) => values.get(String(params[1])));
  const guard = vi.fn(async () => {});
  return { graph, core, owner, marketId, blockHash, positionId, rpc, guard };
}

describe('closed Pool claims on CW-233 Build 2', () => {
  it.each([[0n, false, false], [1n, true, false], [2n, false, true], [3n, true, true]] as const)(
    'reads pending flags from mask %s after checking the closed owner', async (mask, token0, token1) => {
      const input = fixture(mask);
      await expect(readCurrentClosedPoolRecovery(input)).resolves.toEqual([token0, token1]);
      const tag = { blockHash, requireCanonical: true };
      expect(input.rpc.mock.calls).toEqual([
        ['eth_getStorageAt', [core, ownerSlot, tag]],
        ['eth_getStorageAt', [core, claimsSlot, tag]],
      ]);
    });

  it('refuses another closed owner before reading the flags', async () => {
    const input = fixture(3n, 10n);
    await expect(readCurrentClosedPoolRecovery(input)).rejects.toThrow('closed Pool owner');
    expect(input.rpc).toHaveBeenCalledTimes(1);
  });

  it('fails closed for an unrelated graph and invalid flag bits', async () => {
    const input = fixture(4n);
    await expect(readCurrentClosedPoolRecovery({ ...input, graph: 'old' })).rejects.toThrow('recovery layout');
    expect(input.rpc).not.toHaveBeenCalled();
    await expect(readCurrentClosedPoolRecovery(input)).rejects.toThrow('claim flags');
  });

  it('rejects a wallet session that changes while the owner lookup is pending', async () => {
    const input = fixture();
    input.guard.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Wallet changed.'));
    await expect(readCurrentClosedPoolRecovery(input)).rejects.toThrow('Wallet changed.');
    expect(input.rpc).toHaveBeenCalledTimes(1);
  });
});
