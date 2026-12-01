import { STAGED_BUILD13_DEX_CANDIDATE as current } from './currentDexBuild13Candidate';

export const selectCurrentDexCandidate = (target: unknown) => {
  if (target === undefined || target === current.graph) return current;
  throw new Error('Unknown current DEX target.');
};

type Identity = Readonly<{ graph: string; packageSha256: string; core: string }>;
export const isFixedCurrentDexCandidate = (candidate: Identity | undefined): boolean => !!candidate &&
  candidate.graph === current.graph && candidate.packageSha256 === current.packageSha256 && candidate.core.toLowerCase() === current.core.toLowerCase();
