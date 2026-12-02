import { Interface, keccak256 } from '@coti-io/coti-ethers';
import { readDirectTradeV2PublicTradeTerms, readDirectTradeV2TradeTerms } from './directTradeV2Actions';
import { confirmLinkTradeV2Transaction, sendLinkTradeV2Transaction, type LinkTradeV2CreationRecord } from './linkTradeV2CreationFlow';
import { createIndexedDbLinkTradeV2CreationStore, type LinkTradeV2CreationStore, type LinkTradeV2CreationStoredRow } from './linkTradeV2CreationStore';
import { findLinkTradeV2Transaction } from './linkTradeV2TransactionRecovery';
import { readLinkTradeV2ReceiptEvents } from './linkTradeV2OwnerActions';
import { decryptPrivateUint256Output } from './privateUint256';
import { assertOwnerTradeV2CapabilityCurrent, assertOwnerTradeV2CapabilitySnapshotCurrent, getOwnerTradeV2CapabilityBinding, type OwnerTradeV2MetaMaskCapability } from './ownerTradeV2Capability';
import { assertAttestedTradeHistoryV2Deployment, type AttestedTradeHistoryV2Deployment, type TradeHistoryV2ReadCapability } from './tradeHistoryV2Chain';

const step = 'claim-superseded-refund';
const abi = new Interface([
  'function claimSupersededTradeRefund(uint256)',
  'event DirectTradeRefundClaimed(uint256 indexed tradeId,address indexed maker)',
  'event NativeCreditRecorded(address indexed recipient,uint256 amount)'
]);
const publicTransfer = new Interface(['event Transfer(address indexed from,address indexed to,uint256 value)']);
const privateTransfer = new Interface(['event Transfer(address indexed from,address indexed to,(uint256 ciphertextHigh,uint256 ciphertextLow) senderValue,(uint256 ciphertextHigh,uint256 ciphertextLow) receiverValue)']);

const calldata = (tradeId: string): string => {
  if (!/^[1-9][0-9]*$/.test(tradeId) || BigInt(tradeId) >= 1n << 256n) throw new Error('Invalid Direct refund offer ID.');
  return abi.encodeFunctionData('claimSupersededTradeRefund', [tradeId]);
};

export const createDirectTradeV2Refund = ({ ownerAddress, readCapability, deployment, getPrivateCapability, store }: {
  ownerAddress: string;
  readCapability: TradeHistoryV2ReadCapability;
  deployment: AttestedTradeHistoryV2Deployment;
  getPrivateCapability?: () => Promise<OwnerTradeV2MetaMaskCapability>;
  store?: LinkTradeV2CreationStore;
}) => {
  assertAttestedTradeHistoryV2Deployment(deployment, 'direct-v2');
  if (!deployment.directSupersededRefund) throw new Error('Direct refund claim is unavailable for this escrow.');
  const owner = ownerAddress.toLowerCase(), to = deployment.contractAddress;
  const ownerKey = `${deployment.chainId}:${to}:${deployment.runtimeBytecodeHash}:${owner}`;
  const finalityLagBlocks = BigInt(deployment.finalityLagBlocks);
  const journal = () => store ??= createIndexedDbLinkTradeV2CreationStore(undefined, 'chainwhisper-direct-refund-v1');
  const active = async () => {
    const row = await journal().active(ownerKey);
    if (!row) return null;
    const saved = JSON.parse(row.sealed) as { tradeId: string; record: LinkTradeV2CreationRecord };
    const { tradeId, record } = saved;
    if (row.ownerKey !== ownerKey || row.activeOwner !== ownerKey || !record || record.step !== step ||
        record.chainId !== deployment.chainId || record.owner !== owner || record.to !== to || record.value !== undefined ||
        record.dataHash !== keccak256(calldata(tradeId)) || (record.state !== 'sending' && record.state !== 'submitted') ||
        !Number.isSafeInteger(record.nonce) || record.nonce < 0 || !/^[1-9][0-9]*$/.test(record.gasLimit) || !/^[1-9][0-9]*$/.test(record.gasPrice)) {
      throw new Error('Saved Direct refund does not match this owner and escrow.');
    }
    return { row, tradeId, record };
  };

  const persist = (tradeId: string, initial?: LinkTradeV2CreationStoredRow) => {
    let current = initial;
    return async (record: LinkTradeV2CreationRecord) => {
      const activeOwner = record.state === 'sending' || record.state === 'submitted' ? ownerKey : undefined;
      const sealed = JSON.stringify({ tradeId, record });
      const next = current
        ? { ...current, revision: current.revision + 1, activeOwner, sealed }
        : { id: crypto.randomUUID(), ownerKey, activeOwner, createdAt: Date.now(), revision: 1, sealed };
      if (current) await journal().replace(next, current.revision);
      else await journal().claim(next);
      current = next;
    };
  };

  const bind = (capability: OwnerTradeV2MetaMaskCapability) => {
    const binding = getOwnerTradeV2CapabilityBinding(capability);
    const provider = binding.readProvider;
    if (binding.ownerAddress !== owner || binding.chainId.toString() !== deployment.chainId || !provider) {
      throw new Error('Direct refund requires the connected maker and its verified chain.');
    }
    return { binding, provider };
  };

  const requireLock = async (tradeId: string, locked: boolean) => {
    const trade = await readDirectTradeV2PublicTradeTerms({ capability: readCapability, deployment, ownerAddress: owner, tradeId });
    if (trade.maker !== owner || trade.tradeId !== tradeId || trade.status !== 'superseded' || trade.offerLocked !== locked) {
      throw new Error(locked ? 'This wallet has no locked refund for the selected offer.' : 'The selected refund lock did not clear.');
    }
    return trade;
  };

  const verifyRelease = (capability: OwnerTradeV2MetaMaskCapability, tradeId: string) => async (value: unknown) => {
    type Log = { address: string; transactionHash: string; blockHash: string; blockNumber: number; removed?: boolean; topics: readonly string[]; data: string };
    const receipt = value as { hash?: string; transactionHash?: string; blockNumber: number; blockHash: string; logs: readonly Log[] };
    const expected = abi.encodeEventLog(abi.getEvent('DirectTradeRefundClaimed')!, [tradeId, owner]);
    const matches = receipt.logs.filter(log => log.address.toLowerCase() === to && log.transactionHash === (receipt.hash ?? receipt.transactionHash) &&
      log.blockNumber === receipt.blockNumber && log.blockHash === receipt.blockHash && log.removed !== true &&
      log.data === expected.data && log.topics.join(',') === expected.topics.join(','));
    if (matches.length !== 1) throw new Error('Direct receipt does not contain the exact refund event.');
    const trade = await requireLock(tradeId, false);
    if (trade.offerAsset.assetType === 'native') {
      // The attested escrow sends the full amount or records the same amount as a maker credit.
      const credits = readLinkTradeV2ReceiptEvents(value, to, abi, 'NativeCreditRecorded');
      if (credits.length > 1 || credits.some(credit => credit.recipient.toLowerCase() !== owner ||
          credit.amount.toString() !== trade.offerAmount)) throw new Error('Direct native refund credit is not exact.');
      return;
    }
    const privateAsset = trade.offerAsset.assetType === 'private-erc20';
    const transfers = readLinkTradeV2ReceiptEvents(value, trade.offerAsset.token, privateAsset ? privateTransfer : publicTransfer, 'Transfer');
    if (transfers.length !== 1 || transfers[0].from.toLowerCase() !== to || transfers[0].to.toLowerCase() !== owner) {
      throw new Error('Direct refund transfer is not exact.');
    }
    let amount = trade.offerAmount;
    let received = transfers[0].value as bigint | undefined;
    if (privateAsset) {
      const current = getPrivateCapability ? await getPrivateCapability() : capability;
      const { binding } = bind(current);
      const terms = await readDirectTradeV2TradeTerms({ capability: current, readCapability, deployment, tradeId, decryptPrivateAmounts: true });
      amount = terms.offerAmount;
      received = decryptPrivateUint256Output(binding.signer, transfers[0].receiverValue);
      await assertOwnerTradeV2CapabilitySnapshotCurrent(binding);
    }
    if (!amount || !received || received.toString() !== amount) throw new Error('Direct refund amount differs from the locked offer.');
  };

  return Object.freeze({
    pending: async () => (await active())?.tradeId ?? null,
    claim: async (capability: OwnerTradeV2MetaMaskCapability, tradeId: string) => {
      const data = calldata(tradeId);
      const { binding, provider } = bind(capability);
      if (await active()) throw new Error('A Direct refund is pending. Check its confirmation before sending again.');
      const save = persist(tradeId);
      await sendLinkTradeV2Transaction({ binding, step, to, data, finalityLagBlocks, onPending: async record => {
        if (record.state === 'sending') {
          if (await provider.getTransactionCount(owner, 'latest') !== record.nonce ||
              await provider.getTransactionCount(owner, 'pending') !== record.nonce) {
            throw new Error('The maker wallet has a pending transaction.');
          }
        }
        await save(record);
      }, admit: async () => { await requireLock(tradeId, true); }, complete: verifyRelease(capability, tradeId) });
    },
    reconcile: async (capability: OwnerTradeV2MetaMaskCapability, tradeId: string): Promise<'pending' | 'confirmed' | 'failed'> => {
      const { binding, provider } = bind(capability);
      await assertOwnerTradeV2CapabilityCurrent(binding);
      const saved = await active();
      if (!saved || saved.tradeId !== tradeId) throw new Error('There is no saved Direct refund for the selected offer.');
      const save = persist(tradeId, saved.row);
      const found = await findLinkTradeV2Transaction(provider, saved.record, {
        advanceSearch: async (nonce, search) => {
          if (nonce !== saved.record.nonce) throw new Error('Direct refund recovery nonce changed.');
          await save({ ...saved.record, search });
        }
      });
      if (!found) return 'pending';
      const head = await provider.getBlock('latest');
      if (!head || BigInt(head.number) < BigInt(found.receipt.blockNumber) + finalityLagBlocks) return 'pending';
      await confirmLinkTradeV2Transaction(binding, found.record, found.receipt, save, verifyRelease(capability, tradeId), async () => {});
      return found.record.mined?.outcome ? 'failed' : 'confirmed';
    },
    close: () => store?.close?.()
  });
};
