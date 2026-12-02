import { STAGED_BUILD13_DEX_CANDIDATE as current } from './currentDexBuild13Candidate';
import { CW235_DESKTOP_RELEASE, selectCw235DesktopRelease } from './cw235DesktopRelease';
import type { CurrentCheapDexCandidate } from './dexV2Deployment';

type SelectedDexCandidate = Omit<typeof current | typeof CW235_DESKTOP_RELEASE.dex, 'pairs'> & Pick<CurrentCheapDexCandidate, 'pairs'>;

export const selectCurrentDexCandidate = (target: unknown, desktopOption?: unknown): SelectedDexCandidate => {
  const desktop = selectCw235DesktopRelease(desktopOption, target);
  if (desktop) return desktop.dex;
  if (target === undefined || target === current.graph) return current;
  throw new Error('Unknown current DEX target.');
};

type Identity = Readonly<{ graph: string; packageSha256: string; core: string }>;
export const isFixedCurrentDexCandidate = (candidate: Identity | undefined): boolean => !!candidate &&
  [current, CW235_DESKTOP_RELEASE.dex].some(expected => candidate.graph === expected.graph &&
    candidate.packageSha256 === expected.packageSha256 && candidate.core.toLowerCase() === expected.core.toLowerCase());
