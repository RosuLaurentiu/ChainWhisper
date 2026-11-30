import { describe, expect, it, vi } from 'vitest';
import {
  TRADE_AGENT_PAYMENT_PROTOCOL_VERSION,
  TRADE_AGENT_PAYMENT_FEE_RECIPIENT,
  TRADE_AGENT_PAYMENT_FEE_TOKEN_ADDRESS,
  TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY,
  buildTradeAgentRecoveryMessage,
  doesTradeAgentPaymentRetryMatch,
  hashTradeAgentPaymentRequest,
  isTradeAgentRetryTextOmitted,
  normalizeTradeAgentPaymentResult,
  orchestrateTradeAgentPayment,
  readTradeAgentPaymentRetry,
  stableStringifyTradeAgentPaymentValue,
  writeTradeAgentPaymentRetry,
  type TradeAgentPaymentQuote,
  type TradeAgentPaymentRequest,
  type TradeAgentPaymentRetryRecord
} from './tradeAgentPayment';
import { encodeTradeLink } from './tradeLinks';

const PAYER = '0x1111111111111111111111111111111111111111';
const RECIPIENT = TRADE_AGENT_PAYMENT_FEE_RECIPIENT.toLowerCase();
const TOKEN = TRADE_AGENT_PAYMENT_FEE_TOKEN_ADDRESS.toLowerCase();
const REQUEST_ID = '123e4567-e89b-42d3-a456-426614174000';
const PAYMENT_HASH = `0x${'4'.repeat(64)}`;
const SIGNATURE = `0x${'5'.repeat(130)}`;
const ISSUED_AT = '2026-07-23T10:00:00.000Z';
const EXPIRES_AT = '2026-07-23T10:15:00.000Z';
const NOW = Date.parse('2026-07-23T10:05:00.000Z');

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

const request: TradeAgentPaymentRequest = {
  action: 'find_price',
  context: {
    surface: 'agent',
    quote: { amount: '10', buyToken: 'COTI', sellToken: 'WISP' }
  },
  payerAddress: PAYER,
  prompt: 'Buy 10 COTI with WISP.'
};

const buildAuthorizationMessage = (
  requestHash: string,
  requestValue: TradeAgentPaymentRequest = request
): string => [
  'ChainWhisper Trade Agent payment authorization',
  'Version: 2',
  'Chain ID: 2632500',
  `Request ID: ${REQUEST_ID}`,
  `Request hash: ${requestHash}`,
  `Action: ${requestValue.action}`,
  `Payer: ${requestValue.payerAddress.toLowerCase()}`,
  `Fee token: ${TOKEN}`,
  'Fee amount (base units): 12000',
  `Fee recipient: ${RECIPIENT}`,
  `Issued at: ${ISSUED_AT}`,
  `Expires at: ${EXPIRES_AT}`,
  'This signature authorizes one public WISP payment and does not execute a trade.'
].join('\n');

const createQuote = async (
  requestValue: TradeAgentPaymentRequest = request
): Promise<TradeAgentPaymentQuote> => {
  const requestHash = await hashTradeAgentPaymentRequest(requestValue);
  return {
    authorizationMessage: buildAuthorizationMessage(requestHash, requestValue),
    expiresAt: EXPIRES_AT,
    feeAmountWei: '12000',
    feeRecipient: RECIPIENT,
    feeTokenAddress: TOKEN,
    feeTokenDecimals: 6,
    feeTokenSymbol: 'WISP',
    issuedAt: ISSUED_AT,
    quoteToken: 'signed_quote.payload',
    requestHash,
    requestId: REQUEST_ID
  };
};

const createRetryRecord = async (
  requestValue: TradeAgentPaymentRequest = request
): Promise<TradeAgentPaymentRetryRecord> => {
  const quote = await createQuote(requestValue);
  return {
    version: TRADE_AGENT_PAYMENT_PROTOCOL_VERSION,
    ...requestValue,
    requestId: quote.requestId,
    requestHash: quote.requestHash,
    quoteToken: quote.quoteToken,
    payerSignature: SIGNATURE,
    paymentTxHash: PAYMENT_HASH,
    issuedAt: quote.issuedAt,
    expiresAt: quote.expiresAt
  };
};

const createCallbacks = (result: unknown = {
  requestId: REQUEST_ID,
  status: 'completed',
  response: { answer: 'Done.' }
}) => ({
  createQuote: vi.fn(createQuote),
  signAuthorization: vi.fn(async () => SIGNATURE),
  transferPayment: vi.fn(async () => PAYMENT_HASH),
  runRequest: vi.fn(async () => result)
});

describe('tradeAgentPayment', () => {
  it('stable-stringifies request data independently of object key order', () => {
    expect(stableStringifyTradeAgentPaymentValue({ z: 1, a: { y: 2, x: 3 } })).toBe(
      '{"a":{"x":3,"y":2},"z":1}'
    );
  });

  it('rejects bare wallet credentials and encoded private trade links before quoting', async () => {
    const privateCode = encodeTradeLink(22, `0x${'ab'.repeat(32)}`);
    const privatePath = `/otcdesk/terminal/l/${privateCode}`;
    const nestedRedirect = Array.from({ length: 6 }).reduce<string>(
      (value) => `?p=${encodeURIComponent(value)}`,
      privatePath
    );
    const unsafePrompts = [
      'test test test test test test test test test test test junk',
      'cd'.repeat(32),
      privatePath,
      encodeURIComponent(privatePath),
      nestedRedirect,
      `?noise=%ZZ&p=${encodeURIComponent(privatePath)}`,
      privateCode
    ];

    for (const prompt of unsafePrompts) {
      await expect(hashTradeAgentPaymentRequest({ ...request, prompt })).rejects.toThrow('private material');
    }
  });

  it('allows ordinary prose and encoded public trade links in payment requests', async () => {
    const publicCode = encodeTradeLink(22);

    await expect(hashTradeAgentPaymentRequest({
      ...request,
      prompt: `Explain the public order /otcdesk/terminal/l/${publicCode}`
    })).resolves.toMatch(/^0x[0-9a-f]{64}$/u);
  });

  it('builds the exact read-only recovery message expected by the Edge Function', () => {
    expect(
      buildTradeAgentRecoveryMessage({
        payerAddress: PAYER.toUpperCase().replace('0X', '0x'),
        requestId: REQUEST_ID.toUpperCase(),
        signedAt: '2026-07-23T10:20:00.000Z'
      })
    ).toBe([
      'ChainWhisper Trade Agent response recovery',
      'Version: 2',
      'Chain ID: 2632500',
      `Request ID: ${REQUEST_ID}`,
      `Payer: ${PAYER}`,
      'Signed at: 2026-07-23T10:20:00.000Z',
      'This is a read-only request to recover one paid Agent response.'
    ].join('\n'));
  });

  it('signs before transferring and never charges when signing is cancelled', async () => {
    const storage = createMemoryStorage();
    const events: string[] = [];
    const callbacks = createCallbacks();
    callbacks.createQuote.mockImplementation(async (input) => {
      events.push('quote');
      return createQuote(input);
    });
    callbacks.signAuthorization.mockImplementation(async () => {
      events.push('sign');
      throw new Error('User rejected the signature.');
    });
    callbacks.transferPayment.mockImplementation(async () => {
      events.push('transfer');
      return PAYMENT_HASH;
    });

    await expect(
      orchestrateTradeAgentPayment({ callbacks, request, storage, now: () => NOW })
    ).rejects.toThrow('User rejected the signature.');
    expect(events).toEqual(['quote', 'sign']);
    expect(callbacks.transferPayment).not.toHaveBeenCalled();
    expect(callbacks.runRequest).not.toHaveBeenCalled();
    expect(readTradeAgentPaymentRetry(storage)).toBeNull();
  });

  it('rejects an unexpected fee destination before requesting a signature', async () => {
    const storage = createMemoryStorage();
    const callbacks = createCallbacks();
    callbacks.createQuote.mockImplementation(async (input) => ({
      ...await createQuote(input),
      feeRecipient: '0x9999999999999999999999999999999999999999'
    }));

    await expect(
      orchestrateTradeAgentPayment({
        callbacks,
        request,
        storage,
        now: () => NOW
      })
    ).rejects.toThrow('payment quote is invalid');
    expect(callbacks.signAuthorization).not.toHaveBeenCalled();
    expect(callbacks.transferPayment).not.toHaveBeenCalled();
  });

  it('checks quote expiry again after signing and before transfer', async () => {
    const storage = createMemoryStorage();
    const callbacks = createCallbacks();
    const currentTime = vi.fn()
      .mockReturnValueOnce(NOW)
      .mockReturnValueOnce(NOW)
      .mockReturnValueOnce(Date.parse('2026-07-23T10:16:00.000Z'));

    await expect(
      orchestrateTradeAgentPayment({
        callbacks,
        request,
        storage,
        now: currentTime
      })
    ).rejects.toThrow('expired before payment');
    expect(callbacks.signAuthorization).toHaveBeenCalledTimes(1);
    expect(callbacks.transferPayment).not.toHaveBeenCalled();
    expect(callbacks.runRequest).not.toHaveBeenCalled();
  });

  it('requires enough quote lifetime for the payment to be mined', async () => {
    const storage = createMemoryStorage();
    const callbacks = createCallbacks();
    const almostExpired = Date.parse('2026-07-23T10:14:40.001Z');

    await expect(
      orchestrateTradeAgentPayment({
        callbacks,
        request,
        storage,
        now: () => almostExpired
      })
    ).rejects.toThrow('expired before payment');
    expect(callbacks.signAuthorization).toHaveBeenCalledTimes(1);
    expect(callbacks.transferPayment).not.toHaveBeenCalled();
  });

  it('continues a paid run in memory when localStorage cannot persist it', async () => {
    const storage = {
      getItem: () => null,
      removeItem: () => {},
      setItem: () => {
        throw new Error('Storage quota exceeded.');
      }
    };
    const callbacks = createCallbacks();
    const onPaidRequest = vi.fn();

    await expect(
      orchestrateTradeAgentPayment({
        callbacks,
        onPaidRequest,
        request,
        storage,
        now: () => NOW
      })
    ).resolves.toEqual({
      requestId: REQUEST_ID,
      status: 'completed',
      response: { answer: 'Done.' }
    });
    expect(callbacks.transferPayment).toHaveBeenCalledTimes(1);
    expect(callbacks.runRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentTxHash: PAYMENT_HASH,
        requestId: REQUEST_ID
      })
    );
    expect(onPaidRequest).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: REQUEST_ID }),
      {
        persisted: false,
        storageError: 'Storage quota exceeded.'
      }
    );
  });

  it('reuses the complete in-memory paid record when retry storage is unavailable', async () => {
    const storage = {
      getItem: () => null,
      removeItem: () => {},
      setItem: () => {
        throw new Error('Storage unavailable.');
      }
    };
    let inMemoryRecord: TradeAgentPaymentRetryRecord | null = null;
    const firstCallbacks = createCallbacks({
      requestId: REQUEST_ID,
      status: 'processing',
      retryAfterMs: 2_000
    });
    await orchestrateTradeAgentPayment({
      callbacks: firstCallbacks,
      onPaidRequest: (record) => {
        inMemoryRecord = record;
      },
      request,
      storage,
      now: () => NOW
    });

    const retryCallbacks = createCallbacks({
      requestId: REQUEST_ID,
      status: 'completed',
      response: { answer: 'Recovered from memory.' }
    });
    await expect(
      orchestrateTradeAgentPayment({
        callbacks: retryCallbacks,
        request,
        retryRecord: inMemoryRecord,
        storage,
        now: () => NOW
      })
    ).resolves.toEqual({
      requestId: REQUEST_ID,
      status: 'completed',
      response: { answer: 'Recovered from memory.' }
    });
    expect(retryCallbacks.createQuote).not.toHaveBeenCalled();
    expect(retryCallbacks.signAuthorization).not.toHaveBeenCalled();
    expect(retryCallbacks.transferPayment).not.toHaveBeenCalled();
  });

  it('persists after transfer and reuses the exact paid request without quoting or charging again', async () => {
    const storage = createMemoryStorage();
    const processingCallbacks = createCallbacks({
      requestId: REQUEST_ID,
      status: 'processing',
      retryAfterMs: 2_000
    });

    await expect(
      orchestrateTradeAgentPayment({
        callbacks: processingCallbacks,
        request,
        storage,
        now: () => NOW
      })
    ).resolves.toEqual({
      requestId: REQUEST_ID,
      status: 'processing',
      retryAfterMs: 2_000
    });
    expect(readTradeAgentPaymentRetry(storage, Date.parse(ISSUED_AT))).toMatchObject({
      action: request.action,
      paymentTxHash: PAYMENT_HASH,
      requestId: REQUEST_ID,
      version: 2
    });

    const retryCallbacks = createCallbacks({
      requestId: REQUEST_ID,
      status: 'completed',
      response: { answer: 'Recovered.' }
    });
    await expect(
      orchestrateTradeAgentPayment({
        callbacks: retryCallbacks,
        request: {
          ...request,
          context: {
            quote: { sellToken: 'WISP', buyToken: 'COTI', amount: '10' },
            surface: 'agent'
          }
        },
        storage,
        now: () => NOW
      })
    ).resolves.toEqual({
      requestId: REQUEST_ID,
      status: 'completed',
      response: { answer: 'Recovered.' }
    });
    expect(retryCallbacks.createQuote).not.toHaveBeenCalled();
    expect(retryCallbacks.signAuthorization).not.toHaveBeenCalled();
    expect(retryCallbacks.transferPayment).not.toHaveBeenCalled();
    expect(retryCallbacks.runRequest).toHaveBeenCalledTimes(1);
    expect(readTradeAgentPaymentRetry(storage)).toBeNull();
  });

  it('does not reuse a retry record whose request hash was tampered with', async () => {
    const storage = createMemoryStorage();
    writeTradeAgentPaymentRetry(
      {
        ...await createRetryRecord(),
        requestHash: `0x${'9'.repeat(64)}`
      },
      storage,
      Date.parse(ISSUED_AT)
    );
    const callbacks = createCallbacks({
      requestId: REQUEST_ID,
      status: 'retryable'
    });

    await expect(
      orchestrateTradeAgentPayment({
        callbacks,
        request,
        storage,
        now: () => NOW
      })
    ).resolves.toEqual({ requestId: REQUEST_ID, status: 'retryable' });
    expect(callbacks.createQuote).toHaveBeenCalledTimes(1);
    expect(callbacks.signAuthorization).toHaveBeenCalledTimes(1);
    expect(callbacks.transferPayment).toHaveBeenCalledTimes(1);
  });

  it('requires a new quote, signature, and payment when any exact request input changes', async () => {
    const storage = createMemoryStorage();
    writeTradeAgentPaymentRetry(
      await createRetryRecord(),
      storage,
      Date.parse(ISSUED_AT)
    );
    const changedRequest = { ...request, prompt: 'Buy 11 COTI with WISP.' };
    const callbacks = createCallbacks({
      requestId: REQUEST_ID,
      status: 'retryable'
    });
    callbacks.createQuote.mockImplementation(createQuote);

    await expect(
      orchestrateTradeAgentPayment({
        callbacks,
        request: changedRequest,
        storage,
        now: () => NOW
      })
    ).resolves.toEqual({ requestId: REQUEST_ID, status: 'retryable' });
    expect(callbacks.createQuote).toHaveBeenCalledTimes(1);
    expect(callbacks.signAuthorization).toHaveBeenCalledTimes(1);
    expect(callbacks.transferPayment).toHaveBeenCalledTimes(1);
    expect(readTradeAgentPaymentRetry(storage, Date.parse(ISSUED_AT))).toMatchObject({
      prompt: changedRequest.prompt,
      paymentTxHash: PAYMENT_HASH
    });
  });

  it('preserves an outstanding paid request and reuses only its exact retry', async () => {
    const storage = createMemoryStorage();
    const paidRequest = await createRetryRecord();
    writeTradeAgentPaymentRetry(paidRequest, storage, NOW);
    const changedRequest = { ...request, prompt: 'Buy 11 COTI with WISP.' };
    const conflictingCallbacks = createCallbacks();

    await expect(
      orchestrateTradeAgentPayment({
        callbacks: conflictingCallbacks,
        rejectConflictingRetry: true,
        request: changedRequest,
        storage,
        now: () => NOW
      })
    ).rejects.toThrow('Recover the existing paid Trade Agent request');
    expect(conflictingCallbacks.createQuote).not.toHaveBeenCalled();
    expect(conflictingCallbacks.signAuthorization).not.toHaveBeenCalled();
    expect(conflictingCallbacks.transferPayment).not.toHaveBeenCalled();
    expect(conflictingCallbacks.runRequest).not.toHaveBeenCalled();
    expect(readTradeAgentPaymentRetry(storage, NOW)).toEqual(paidRequest);

    const exactRetryCallbacks = createCallbacks({
      requestId: REQUEST_ID,
      status: 'completed',
      response: { answer: 'Recovered without another charge.' }
    });
    await expect(
      orchestrateTradeAgentPayment({
        callbacks: exactRetryCallbacks,
        rejectConflictingRetry: true,
        request,
        storage,
        now: () => NOW
      })
    ).resolves.toMatchObject({
      status: 'completed',
      response: { answer: 'Recovered without another charge.' }
    });
    expect(exactRetryCallbacks.createQuote).not.toHaveBeenCalled();
    expect(exactRetryCallbacks.signAuthorization).not.toHaveBeenCalled();
    expect(exactRetryCallbacks.transferPayment).not.toHaveBeenCalled();
    expect(exactRetryCallbacks.runRequest).toHaveBeenCalledTimes(1);
  });

  it('rejects and removes corrupt or legacy retry storage', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY,
      JSON.stringify({ version: 1, txHash: PAYMENT_HASH })
    );
    expect(readTradeAgentPaymentRetry(storage)).toBeNull();
    expect(storage.getItem(TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY)).toBeNull();

    storage.setItem(TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY, '{not-json');
    expect(readTradeAgentPaymentRetry(storage)).toBeNull();
    expect(storage.getItem(TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY)).toBeNull();
  });

  it('preserves processing and retryable wrappers and clears only completed', async () => {
    expect(
      normalizeTradeAgentPaymentResult(
        { requestId: REQUEST_ID, status: 'processing', retryAfterMs: 1_500 },
        REQUEST_ID
      )
    ).toEqual({ requestId: REQUEST_ID, status: 'processing', retryAfterMs: 1_500 });
    expect(
      normalizeTradeAgentPaymentResult(
        { requestId: REQUEST_ID, status: 'retryable' },
        REQUEST_ID
      )
    ).toEqual({ requestId: REQUEST_ID, status: 'retryable' });
    expect(
      normalizeTradeAgentPaymentResult(
        { requestId: REQUEST_ID, status: 'completed', response: { answer: 'Safe.' } },
        REQUEST_ID
      )
    ).toEqual({
      requestId: REQUEST_ID,
      status: 'completed',
      response: { answer: 'Safe.' }
    });
    expect(() =>
      normalizeTradeAgentPaymentResult(
        { requestId: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', status: 'completed', response: {} },
        REQUEST_ID
      )
    ).toThrow('another request');
  });

  it('keeps the paid retry when the run transport fails', async () => {
    const storage = createMemoryStorage();
    const callbacks = createCallbacks();
    callbacks.runRequest.mockRejectedValue(new Error('Connection lost.'));

    await expect(
      orchestrateTradeAgentPayment({
        callbacks,
        request,
        storage,
        now: () => NOW
      })
    ).resolves.toEqual({
      requestId: REQUEST_ID,
      status: 'retryable',
      error: 'Connection lost.'
    });
    expect(readTradeAgentPaymentRetry(storage, Date.parse(ISSUED_AT))).not.toBeNull();
  });

  it('does not mislabel terminal payment verification errors as retryable', async () => {
    const storage = createMemoryStorage();
    const callbacks = createCallbacks();
    callbacks.runRequest.mockRejectedValue(
      Object.assign(new Error('Payment verification failed.'), {
        tradeAgentRetryable: false
      })
    );

    await expect(
      orchestrateTradeAgentPayment({
        callbacks,
        request,
        storage,
        now: () => NOW
      })
    ).rejects.toThrow('Payment verification failed.');
    expect(readTradeAgentPaymentRetry(storage, Date.parse(ISSUED_AT))).not.toBeNull();
  });
});

describe('Trade Agent payment record at the payment hash (CW-201)', () => {
  it('saves the record when the wallet returns the hash and keeps it when the confirmation is not known', async () => {
    const storage = createMemoryStorage();
    const callbacks = createCallbacks();
    const paid = vi.fn();
    callbacks.transferPayment.mockImplementation((async ({ onSubmitted }: { onSubmitted: (hash: string) => void }) => {
      onSubmitted(PAYMENT_HASH);
      // The record is on disk before the confirmation wait ends.
      expect(readTradeAgentPaymentRetry(storage, NOW)?.paymentTxHash).toBe(PAYMENT_HASH);
      throw new Error('WISP transfer was submitted, but COTI confirmation timed out.');
    }) as never);

    const result = await orchestrateTradeAgentPayment({ callbacks, onPaidRequest: paid, request, storage, now: () => NOW });

    expect(result).toMatchObject({ requestId: REQUEST_ID, status: 'retryable' });
    expect((result as { error?: string }).error).toContain('No second payment is needed');
    expect(callbacks.runRequest).not.toHaveBeenCalled();
    expect(paid).toHaveBeenCalledTimes(1);
    expect(readTradeAgentPaymentRetry(storage, NOW)).toMatchObject({ paymentTxHash: PAYMENT_HASH, requestId: REQUEST_ID });

    // The next try for the same request, for example after a reload, does not quote, sign or pay again.
    const retry = createCallbacks();
    await expect(orchestrateTradeAgentPayment({ callbacks: retry, request, storage, now: () => NOW }))
      .resolves.toMatchObject({ status: 'completed' });
    expect(retry.createQuote).not.toHaveBeenCalled();
    expect(retry.signAuthorization).not.toHaveBeenCalled();
    expect(retry.transferPayment).not.toHaveBeenCalled();
    expect(retry.runRequest).toHaveBeenCalledWith(expect.objectContaining({ paymentTxHash: PAYMENT_HASH }));
  });

  it('removes the record when the payment has a failed receipt, so a new payment is possible', async () => {
    const storage = createMemoryStorage();
    const callbacks = createCallbacks();
    const paid = vi.fn();
    const reverted = Object.assign(new Error('WISP transfer failed on-chain.'), { code: 'WALLET_FUND_TRANSFER_REVERTED' });
    callbacks.transferPayment.mockImplementation((async ({ onSubmitted }: { onSubmitted: (hash: string) => void }) => {
      onSubmitted(PAYMENT_HASH);
      throw reverted;
    }) as never);

    await expect(orchestrateTradeAgentPayment({ callbacks, onPaidRequest: paid, request, storage, now: () => NOW }))
      .rejects.toBe(reverted);
    expect(storage.getItem(TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY)).toBeNull();
    expect(paid).not.toHaveBeenCalled();
    expect(callbacks.runRequest).not.toHaveBeenCalled();
  });

  it('keeps no record when the wallet did not send the payment', async () => {
    const storage = createMemoryStorage();
    const callbacks = createCallbacks();
    const rejected = new Error('User rejected the request.');
    callbacks.transferPayment.mockRejectedValue(rejected as never);

    await expect(orchestrateTradeAgentPayment({ callbacks, request, storage, now: () => NOW })).rejects.toBe(rejected);
    expect(storage.getItem(TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY)).toBeNull();
  });

  it('ignores an invalid hash from the wallet and still records the final hash', async () => {
    const storage = createMemoryStorage();
    const callbacks = createCallbacks();
    callbacks.transferPayment.mockImplementation((async ({ onSubmitted }: { onSubmitted: (hash: string) => void }) => {
      onSubmitted('not-a-hash');
      expect(storage.getItem(TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY)).toBeNull();
      return PAYMENT_HASH;
    }) as never);

    await expect(orchestrateTradeAgentPayment({ callbacks, request, storage, now: () => NOW }))
      .resolves.toMatchObject({ status: 'completed' });
    expect(callbacks.runRequest).toHaveBeenCalledWith(expect.objectContaining({ paymentTxHash: PAYMENT_HASH }));
  });
});

describe('Trade Agent chat request in browser storage (CW-201)', () => {
  const SECRET_TEXT = 'I can sell 1,250 BCN at 0.62 HBR until tomorrow.';
  const chatRequest: TradeAgentPaymentRequest = {
    action: 'chat_to_trade',
    context: { clientSurface: 'chat', selectedMessage: { direction: 'incoming', text: SECRET_TEXT }, linkedTrade: null },
    payerAddress: PAYER,
    prompt: 'Turn the explicitly selected chat message into a ChainWhisper trade draft.'
  };
  const otherMessage: TradeAgentPaymentRequest = {
    ...chatRequest,
    context: { clientSurface: 'chat', selectedMessage: { direction: 'incoming', text: 'A different private message.' }, linkedTrade: null }
  };

  it('stores no message text, and gives the caller the full record', async () => {
    const storage = createMemoryStorage();
    const record = await createRetryRecord(chatRequest);

    const returned = writeTradeAgentPaymentRetry(record, storage, NOW);

    expect(JSON.stringify(returned)).toContain(SECRET_TEXT);
    expect(storage.getItem(TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY)).not.toContain(SECRET_TEXT);
    expect(storage.getItem(TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY)).not.toContain('1,250');
    const stored = readTradeAgentPaymentRetry(storage, NOW);
    expect(stored).toMatchObject({ requestId: REQUEST_ID, requestHash: record.requestHash, paymentTxHash: PAYMENT_HASH });
    expect(isTradeAgentRetryTextOmitted(stored!)).toBe(true);
    expect(isTradeAgentRetryTextOmitted(record)).toBe(false);
  });

  it('keeps the text of a request that is not from Chat', async () => {
    const storage = createMemoryStorage();
    writeTradeAgentPaymentRetry(await createRetryRecord(), storage, NOW);
    expect(storage.getItem(TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY)).toContain(request.prompt);
    expect(isTradeAgentRetryTextOmitted(readTradeAgentPaymentRetry(storage, NOW)!)).toBe(false);
  });

  it('matches a stored chat record only with the hash of the same request', async () => {
    const storage = createMemoryStorage();
    const record = await createRetryRecord(chatRequest);
    writeTradeAgentPaymentRetry(record, storage, NOW);
    const stored = readTradeAgentPaymentRetry(storage, NOW)!;

    expect(doesTradeAgentPaymentRetryMatch(stored, chatRequest, record.requestHash)).toBe(true);
    expect(doesTradeAgentPaymentRetryMatch(stored, chatRequest)).toBe(false);
    expect(doesTradeAgentPaymentRetryMatch(stored, otherMessage, await hashTradeAgentPaymentRequest(otherMessage))).toBe(false);
    expect(doesTradeAgentPaymentRetryMatch(stored, otherMessage, record.requestHash)).toBe(true);
    expect(await hashTradeAgentPaymentRequest(otherMessage)).not.toBe(record.requestHash);
  });

  it('runs the paid request again with the full text after a reload, without a new payment', async () => {
    const storage = createMemoryStorage();
    writeTradeAgentPaymentRetry(await createRetryRecord(chatRequest), storage, NOW);
    const callbacks = createCallbacks();

    await expect(orchestrateTradeAgentPayment({ callbacks, request: chatRequest, rejectConflictingRetry: true, storage, now: () => NOW }))
      .resolves.toMatchObject({ status: 'completed' });

    expect(callbacks.createQuote).not.toHaveBeenCalled();
    expect(callbacks.transferPayment).not.toHaveBeenCalled();
    const sent = (callbacks.runRequest.mock.calls as unknown as TradeAgentPaymentRetryRecord[][])[0]?.[0];
    expect(sent?.context).toEqual(chatRequest.context);
    expect(sent?.paymentTxHash).toBe(PAYMENT_HASH);
  });

  it('does not take a different chat message for the paid one and does not remove the paid record', async () => {
    const storage = createMemoryStorage();
    writeTradeAgentPaymentRetry(await createRetryRecord(chatRequest), storage, NOW);
    const before = storage.getItem(TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY);
    const callbacks = createCallbacks();

    await expect(orchestrateTradeAgentPayment({ callbacks, request: otherMessage, rejectConflictingRetry: true, storage, now: () => NOW }))
      .rejects.toThrow('Recover the existing paid Trade Agent request');

    expect(callbacks.createQuote).not.toHaveBeenCalled();
    expect(storage.getItem(TRADE_AGENT_PAYMENT_RETRY_STORAGE_KEY)).toBe(before);
  });
});
