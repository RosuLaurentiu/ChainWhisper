import { describe, expect, it } from 'vitest';
import {
  clearPendingOtcSwapIntent,
  findOtcSwapFillNote,
  readPendingOtcSwapIntentForTrade,
  isPrivateOtcSwapFillNote,
  loadOtcSwapFillNotes,
  rememberOtcSwapFillNote,
  selectOtcSwapFillNotesForOwner,
  rememberPendingOtcSwapIntent
} from './otcSwapIntent';

const createMemoryStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, value);
    }
  };
};

describe('OTC swap intent storage', () => {
  it('remembers a short-lived terminal prefill intent for the matching trade', () => {
    const storage = createMemoryStorage();
    rememberPendingOtcSwapIntent(
      {
        version: 1,
        tradeKey: '0xabc:7',
        tradeId: 7,
        inputMode: 'sell',
        sellTokenKey: 'native:coti',
        sellTokenSymbol: 'COTI',
        sellTokenDecimals: 18,
        buyTokenKey: 'erc20:0x1',
        buyTokenSymbol: 'WISP',
        buyTokenDecimals: 6,
        requestedSellAmountWei: '100',
        requestedBuyAmountWei: '0',
        terminalInputAmountWei: '100',
        terminalInput: { kind: 'standard', inputSide: 'pay' },
        privateLiquidity: false,
        timestamp: 1_000
      },
      storage
    );

    expect(readPendingOtcSwapIntentForTrade('0xABC:7', storage, 1_500)).toMatchObject({
      tradeId: 7,
      terminalInput: { kind: 'standard', inputSide: 'pay' }
    });
    expect(readPendingOtcSwapIntentForTrade('0xabc:8', storage, 1_500)).toBeNull();
  });

  it('expires and clears stale terminal prefill intents', () => {
    const storage = createMemoryStorage();
    rememberPendingOtcSwapIntent(
      {
        version: 1,
        tradeKey: '0xabc:7',
        tradeId: 7,
        inputMode: 'buy',
        sellTokenKey: 'native:coti',
        sellTokenSymbol: 'COTI',
        sellTokenDecimals: 18,
        buyTokenKey: 'erc20:0x1',
        buyTokenSymbol: 'WISP',
        buyTokenDecimals: 6,
        requestedSellAmountWei: '0',
        requestedBuyAmountWei: '100',
        terminalInputAmountWei: '100',
        terminalInput: { kind: 'recurring', displayAction: 'buy', fillSide: 'sell' },
        privateLiquidity: true,
        timestamp: 1_000
      },
      storage
    );

    expect(readPendingOtcSwapIntentForTrade('0xabc:7', storage, 1_000 + 10 * 60 * 1000 + 1)).toBeNull();
    expect(readPendingOtcSwapIntentForTrade('0xabc:7', storage, 1_500)).toBeNull();
  });

  it('stores fill notes keyed by transaction and trade', () => {
    const storage = createMemoryStorage();
    const notes = rememberOtcSwapFillNote(
      {
        tradeKey: '0xabc:7',
        txHash: '0xFILL',
        requestedAmountWei: '100',
        requestedAssetKey: 'native:coti',
        requestedSymbol: 'COTI',
        requestedDecimals: 18,
        requestedRole: 'sold',
        privateLiquidity: false,
        timestamp: 1_000
      },
      storage,
      1_000
    );

    expect(findOtcSwapFillNote(notes, '0xABC:7', '0xfill')).toMatchObject({
      requestedAmountWei: '100',
      txHash: '0xfill'
    });
  });

  it('clears pending intents explicitly', () => {
    const storage = createMemoryStorage();
    rememberPendingOtcSwapIntent(
      {
        version: 1,
        tradeKey: '0xabc:7',
        tradeId: 7,
        inputMode: 'sell',
        sellTokenKey: 'native:coti',
        sellTokenSymbol: 'COTI',
        sellTokenDecimals: 18,
        buyTokenKey: 'erc20:0x1',
        buyTokenSymbol: 'WISP',
        buyTokenDecimals: 6,
        requestedSellAmountWei: '100',
        requestedBuyAmountWei: '0',
        terminalInputAmountWei: '100',
        terminalInput: { kind: 'standard', inputSide: 'pay' },
        privateLiquidity: false,
        timestamp: 1_000
      },
      storage
    );

    clearPendingOtcSwapIntent(storage);

    expect(readPendingOtcSwapIntentForTrade('0xabc:7', storage, 1_500)).toBeNull();
  });
});

describe('fill notes and private trades (CW-204)', () => {
  const OWNER = `0x${'11'.repeat(20)}`;
  const OTHER = `0x${'22'.repeat(20)}`;
  const KEY = 'chainwhisper:p2p:swap-fill-notes:v1';
  const note = (overrides: Record<string, unknown> = {}) => ({
    tradeKey: '0xabc:7',
    txHash: '0xfill',
    requestedAmountWei: '100',
    requestedAssetKey: 'native:coti',
    requestedSymbol: 'COTI',
    requestedDecimals: 18,
    requestedRole: 'sold' as const,
    privateLiquidity: false,
    timestamp: 1_000,
    owner: OWNER,
    ...overrides
  });

  it('keeps a private note in the returned list and out of storage', () => {
    const storage = createMemoryStorage();
    const notes = rememberOtcSwapFillNote(note({ privateLiquidity: true, requestedAmountWei: '777' }), storage, 1_000);
    expect(notes).toHaveLength(1);
    expect(storage.getItem(KEY)).toBe('[]');
    expect(storage.getItem(KEY)).not.toContain('777');
    expect(isPrivateOtcSwapFillNote(note({ requestedAssetKey: `private-erc20:0x${'33'.repeat(20)}` }))).toBe(true);
    expect(isPrivateOtcSwapFillNote(note())).toBe(false);
  });

  it('keeps earlier private notes of the page when a later public note is added', () => {
    const storage = createMemoryStorage();
    const first = rememberOtcSwapFillNote(note({ privateLiquidity: true, txHash: '0xprivate' }), storage, 1_000);
    const second = rememberOtcSwapFillNote(note({ txHash: '0xpublic', tradeKey: '0xabc:8' }), storage, 1_001, first);
    expect(second.map((entry) => entry.txHash)).toEqual(['0xpublic', '0xprivate']);
    expect(storage.getItem(KEY)).toContain('0xpublic');
    expect(storage.getItem(KEY)).not.toContain('0xprivate');
  });

  it('never reads back a private note that an older version stored', () => {
    const storage = createMemoryStorage();
    storage.setItem(KEY, JSON.stringify([note({ privateLiquidity: true, txHash: '0xold' }), note({ txHash: '0xok' })]));
    expect(loadOtcSwapFillNotes(storage, 1_000).map((entry) => entry.txHash)).toEqual(['0xok']);
  });

  it('shows a note only to the wallet that made the fill', () => {
    const notes = [note(), note({ owner: OTHER, txHash: '0xother' }), note({ owner: undefined, txHash: '0xnoowner' })];
    expect(selectOtcSwapFillNotesForOwner(notes, OWNER.toUpperCase().replace('0X', '0x')).map((entry) => entry.txHash)).toEqual(['0xfill']);
    expect(selectOtcSwapFillNotesForOwner(notes, '')).toEqual([]);
    expect(selectOtcSwapFillNotesForOwner(notes, null)).toEqual([]);
  });

  it('stores the owner in lower case and drops an invalid owner', () => {
    const storage = createMemoryStorage();
    const [stored] = rememberOtcSwapFillNote(note({ owner: OWNER.toUpperCase().replace('0X', '0x') }), storage, 1_000);
    expect(stored?.owner).toBe(OWNER);
    const [invalid] = rememberOtcSwapFillNote(note({ owner: 'not-a-wallet', txHash: '0xbad' }), storage, 1_001);
    expect(invalid?.owner).toBeUndefined();
  });
});
