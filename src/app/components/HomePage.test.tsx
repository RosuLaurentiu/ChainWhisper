import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import HomePage from './HomePage';

describe('HomePage app launcher', () => {
  it('presents each app once in the launcher grid without the duplicated core-app list', () => {
    const markup = renderToStaticMarkup(
      <HomePage
        networkName="COTI Testnet"
        onLaunchChat={vi.fn()}
        onOpenSwap={vi.fn()}
        onOpenPrivateTvl={vi.fn()}
        onOpenTrades={vi.fn()}
      />
    );

    expect(markup).not.toContain('Core apps');
    expect(markup).toContain('COTI Testnet privacy hub');
    expect(markup).not.toContain('COTI Mainnet privacy hub');
    expect(markup.match(/<article/g)).toHaveLength(4);
    expect(markup).toContain('Encrypted Chat');
    expect(markup).toContain('DEX &amp; P2P');
    expect(markup).toContain('shared DEX Pools and plain Limit orders');
    expect(markup).toContain('peer-to-peer escrow offers');
    expect(markup).toContain('Privacy Portal');
    expect(markup).toContain('COTI Private TVL');
    expect(markup).toContain('verified Band USD values');
    // CW-178: each app has one button below the header, and the page names the three steps before use.
    // Owner decision, 2026-11-28: Trading is the first card and has the filled button.
    expect(markup.indexOf('DEX &amp; P2P')).toBeLessThan(markup.indexOf('Encrypted Chat'));
    expect(markup.match(/landing-module-card-primary/g)).toHaveLength(1);
    expect(markup.split('landing-module-card-primary')[1].split('</article>')[0]).toContain('Open Trading');
    expect(markup.match(/Open Chat/g)).toHaveLength(1);
    expect(markup.match(/Open Trading/g)).toHaveLength(1);
    expect(markup).not.toContain('landing-hero-actions');
    expect(markup).not.toContain('Your apps');
    expect(markup).toContain('How it works');
    expect(markup.match(/<li>/g)).toHaveLength(3);
    expect(markup).toContain('Connect a wallet');
    expect(markup).toContain('Unlock privacy');
    expect(markup).toContain('Private TVL needs no wallet.');
    // The steps must stay correct at full release: no Testnet-only or beta-only wording.
    expect(markup.replace('COTI Testnet privacy hub', '')).not.toMatch(/testnet|test token|beta/i);
    expect(markup).not.toContain('Home stays wallet-light');
    expect(markup).not.toContain('Each page behaves like its own app');
  });

  it('adds the legal and project footer only through the Home page', () => {
    const markup = renderToStaticMarkup(
      <HomePage
        networkName="COTI Mainnet"
        onLaunchChat={vi.fn()}
        onOpenSwap={vi.fn()}
        onOpenPrivateTvl={vi.fn()}
        onOpenTrades={vi.fn()}
      />
    );

    expect(markup).toContain('<main class="landing-main">');
    expect(markup).toContain('<footer class="landing-footer">');
    expect(markup).toContain('aria-label="ChainWhisper legal and project links"');
    expect(markup).toContain('Privacy');
    expect(markup).toContain('Terms');
    expect(markup).toContain('href="https://github.com/RosuLaurentiu/ChainWhisper"');
    expect(markup).toContain('href="https://github.com/RosuLaurentiu/ChainWhisper#readme"');
    expect(markup).toContain('href="https://github.com/RosuLaurentiu/ChainWhisper/issues"');
    expect(markup.match(/target="_blank"/g)).toHaveLength(3);
    expect(markup.match(/rel="noopener noreferrer"/g)).toHaveLength(3);
  });
});
