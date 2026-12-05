import { afterEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../../../lib/appShared';
import type { ChatWalletRecovery as Recovery } from '../../../lib/chatSubmittedTransaction';
import ChatWalletRecovery from './ChatWalletRecovery';

const effects = vi.hoisted(() => [] as Array<() => void | (() => void)>);
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (run: typeof effects[number]) => effects.push(run),
  useRef: (current: unknown) => ({ current }),
  useState: (value: unknown) => [value, vi.fn()],
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => string | null) => snapshot()
}));

const hash = `0x${'11'.repeat(32)}`;
const fingerprint = `0x${'22'.repeat(32)}`;
const scope = {
  chainId: 7082400n,
  contractAddress: `0x${'33'.repeat(20)}`,
  ownerAddress: `0x${'44'.repeat(20)}`,
  thread: 'group:7'
};
const prefix = `chainwhisper:chat-message-pending:v1:${scope.chainId}:${scope.contractAddress}:${scope.ownerAddress}:${scope.thread}:`;
const message = {
  id: 'group-7-2',
  direction: 'outgoing',
  text: 'fixture',
  groupV2: {
    protocol: 'group-v2', chainId: '7082400', contractAddress: scope.contractAddress, groupId: '7',
    epoch: '3', senderSequence: '4', transactionHash: hash, finality: 'finalized'
  }
} as ChatMessage;

let dispose: (() => void) | void;
function open(record: [string, string], check: Recovery['check'], history: ChatMessage[]) {
  vi.useFakeTimers();
  const [key, value] = record;
  vi.stubGlobal('window', {
    setTimeout,
    clearTimeout,
    localStorage: { length: 1, key: () => key, getItem: (candidate: string) => candidate === key ? value : null }
  });
  const recovery = { scope, check, messages: history };
  ChatWalletRecovery({ recovery });
  dispose = effects.shift()?.();
}

afterEach(() => {
  dispose?.();
  dispose = undefined;
  effects.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('retries the same finalized message after the first automatic read returns pending', async () => {
  const check = vi.fn<Recovery['check']>().mockResolvedValueOnce('pending').mockResolvedValue('confirmed');
  open([prefix + 'wallet-start', JSON.stringify(['3', '4', fingerprint])], check, [message]);
  expect(check).toHaveBeenCalledExactlyOnceWith(hash);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(check.mock.calls).toEqual([[hash], [hash]]);
});

it('looks up a saved transaction hash before any finalized message appears', async () => {
  const check = vi.fn<Recovery['check']>().mockResolvedValue('confirmed');
  open([prefix + hash, `42:${fingerprint}`], check, []);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(check).toHaveBeenCalledExactlyOnceWith(hash);
});

it('retries an unavailable read but stops after the candidate is ruled out', async () => {
  const check = vi.fn<Recovery['check']>().mockRejectedValueOnce(new Error('Receipt temporarily unavailable'))
    .mockResolvedValue('different');
  open([prefix + hash, `42:${fingerprint}`], check, []);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(check.mock.calls).toEqual([[hash], [hash]]);
});

it('cancels the scheduled receipt read when the user leaves the conversation', async () => {
  const check = vi.fn<Recovery['check']>().mockResolvedValue('pending');
  open([prefix + hash, `42:${fingerprint}`], check, []);
  await vi.advanceTimersByTimeAsync(1);
  dispose?.();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(check).toHaveBeenCalledExactlyOnceWith(hash);
});
