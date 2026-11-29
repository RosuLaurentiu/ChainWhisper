import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import ChatReadinessState from './ChatReadinessState';

vi.mock('../../../assets/chainwhisper-owl-security-background-animated.svg?raw', () => ({ default: '<svg></svg>' }));
vi.mock('../../../assets/chainwhisper-owl-security-background-enhanced-4k.webp', () => ({ default: 'owl.webp' }));

describe('ChatReadinessState (CW-198)', () => {
  it('offers Connect wallet when the action is available', () => {
    const markup = renderToStaticMarkup(<ChatReadinessState onOpenHelp={vi.fn()} onConnectWallet={vi.fn()} />);
    expect(markup).toContain('>Connect wallet</button>');
    expect(markup).toContain('Connect a wallet, then unlock privacy.');
    expect(markup).toContain('>Get help</button>');
  });

  it('points to the header when the action is not available', () => {
    const markup = renderToStaticMarkup(<ChatReadinessState onOpenHelp={vi.fn()} />);
    expect(markup).not.toContain('Connect wallet</button>');
    expect(markup).toContain('Connect a wallet in the header, then unlock privacy.');
  });
});
