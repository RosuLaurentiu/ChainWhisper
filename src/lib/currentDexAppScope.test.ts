import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { selectCurrentDexCandidate } from './selectedCurrentDexCandidate';
import { currentDexAppPair, resolveCurrentDexAppCandidate } from './currentDexAppScope';
import { STAGED_SHARED_HISTORY_DEX_CANDIDATE, rejectUnprovenNativeAdmission } from './dexV2Deployment';
import { currentLimitOwnerNativeAdmission } from './currentDexLimit';
import { assertCurrentD06AppAuthority } from './currentDexC1SwapPolicy';
import { CW235_DESKTOP_RELEASE } from './cw235DesktopRelease';

describe('main App DEX scope', () => {
  it('pins the public Testnet build and its deploy check to the selected current graph', () => {
    const workflow = readFileSync(new URL('../../.github/workflows/deploy-pages.yml', import.meta.url), 'utf8');
    const fingerprint = workflow.match(/^ {6}CW235_BUILD_SHA256: '([0-9a-f]{64}|)'\r?$/m)?.[1];
    expect(fingerprint).toBeDefined();
    const graph = fingerprint ? CW235_DESKTOP_RELEASE.dex.graph : selectCurrentDexCandidate(undefined).graph;
    expect(workflow.split(/\r?\n/)).toContain(`      VITE_LOW_RPC_TRIAL: '${graph}'`);
    expect(workflow).toContain('run: npm run build:pages');
    expect(workflow).toContain('--cw235-build-sha256 "$CW235_BUILD_SHA256"');
    expect(workflow).toContain('--graph "$VITE_LOW_RPC_TRIAL" ');
  });
  it('allows the exact shared-history Testnet scope while App swap signing remains held', () => {
    const scope=resolveCurrentDexAppCandidate('coti-testnet-candidate','cheap-history');
    expect(scope.key).toBe('cheap-history');expect(scope.candidate).toBe(STAGED_SHARED_HISTORY_DEX_CANDIDATE);
    for(const market of STAGED_SHARED_HISTORY_DEX_CANDIDATE.pairs){
      const symbols=new Map<string, string>(STAGED_SHARED_HISTORY_DEX_CANDIDATE.tokenMetadata.map(t=>[t.address,t.symbol]));
      const pair=market.tokens.map(token=>symbols.get(token)!)as[string,string];
      expect(currentDexAppPair(scope,pair)).toBe(pair);
    }
    expect(()=>rejectUnprovenNativeAdmission()).toThrow('Successor DEX native App submission admission is absent.');
    expect(()=>assertCurrentD06AppAuthority(scope.candidate.graph)).toThrow();
    expect(currentLimitOwnerNativeAdmission('cheap-history')).toEqual({refresh:true,claim:true,pause:true,resume:true,close:true,topup:true,reprice:true});
    expect(()=>resolveCurrentDexAppCandidate('production','cheap-history')).toThrow();
  });
  it.each(['production', 'development', 'test', ''])('keeps the current beta candidate without an old default in %s', mode => {
    const scope = resolveCurrentDexAppCandidate(mode);
    expect(scope.candidate).toBe(STAGED_SHARED_HISTORY_DEX_CANDIDATE);
    expect(scope.key).toBe('cheap-history');
    expect(currentDexAppPair(scope, ['BCN', 'HBR'])).toEqual(['BCN', 'HBR']);
  });
  it.each([undefined, ''])('uses the maintained beta candidate by default in the Testnet build: %s', selection => {
    const scope = resolveCurrentDexAppCandidate('coti-testnet-candidate', selection);
    expect(scope.candidate).toBe(STAGED_SHARED_HISTORY_DEX_CANDIDATE);
    expect(scope.key).toBe('cheap-history');
    expect(scope.candidate.readyToSign).toBe(false);
    expect(() => assertCurrentD06AppAuthority(scope.candidate.graph)).toThrow('signing hold');
    expect(currentDexAppPair(scope, ['BCN', 'HBR'])).toEqual(['BCN', 'HBR']);
  });
  it.each(['production', 'development', 'test', ''])('rejects b2aa selection outside the Testnet build: %s', mode => {
    expect(() => resolveCurrentDexAppCandidate(mode, 'cheap-exit')).toThrow('Invalid development DEX candidate selection');
  });
  it.each(['cheap-prepared', 'cheap-current', 'cheap-native', 'unknown', ' cheap-exit'])('rejects unsupported explicit selection: %s', selection => {
    expect(() => resolveCurrentDexAppCandidate('coti-testnet-candidate', selection)).toThrow('Invalid development DEX candidate selection');
  });
  it('rejects the previous exit candidate in the Testnet App configuration', () => {
    expect(() => resolveCurrentDexAppCandidate('coti-testnet-candidate', 'cheap-exit'))
      .toThrow('Invalid development DEX candidate selection');
  });
  it.each([['BCN', 'unknown'], ['BCN', 'BCN'], ['Test token 0', 'Test token 1']])('rejects an out-of-scope pair %s/%s', (a, b) => {
    expect(() => currentDexAppPair(resolveCurrentDexAppCandidate('coti-testnet-candidate'), [a, b])).toThrow('outside the development DEX candidate');
  });
});
