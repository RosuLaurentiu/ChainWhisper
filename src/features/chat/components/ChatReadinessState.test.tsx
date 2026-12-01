import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import ChatReadinessState from './ChatReadinessState';

describe('ChatReadinessState (CW-198)', () => {
  it('offers Connect wallet when the action is available', () => {
    const markup = renderToStaticMarkup(<ChatReadinessState onOpenHelp={vi.fn()} onConnectWallet={vi.fn()} />);
    expect(markup).toContain('>Connect wallet</button>');
    expect(markup).toContain('Connect your wallet to use Chat.');
    expect(markup).toContain('wallet-needed-notice');
    expect(markup).toContain('>Get help</button>');
  });

  it('points to the header when the action is not available', () => {
    const markup = renderToStaticMarkup(<ChatReadinessState onOpenHelp={vi.fn()} />);
    expect(markup).not.toContain('Connect wallet</button>');
    expect(markup).toContain('Connect your wallet to use Chat. Use the wallet control in the header.');
  });
});
