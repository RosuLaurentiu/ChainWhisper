import { STAGED_BUILD13_DEX_CANDIDATE } from './currentDexBuild13Candidate';
import { CW235_DESKTOP_RELEASE } from './cw235DesktopRelease';

// A plain snapshot of an active Pool claim is verified from its own transaction: the exact call, the unique event,
// the owner, and the stored owner envelopes. It is not compared with a financial baseline from before the wallet
// request, because that interval contains unrelated swaps and C1 activity. This is correct only for a graph whose
// snapshot call writes snapshot output and context only and moves no token.
// Evidence for graph 7bed: reports/pool-snapshot-verification-2026-11-14 (CW-009.03.03).
// Evidence for graph 9c2c: reports/pool-snapshot-gap-graph-2026-11-16 (CW-089). PositionCommands, SharedPoolClaims,
// PoolOwner and SharedPoolMath have the same source and the same runtime bytecode as on 7bed; the Core differs in two
// constructor values only (factory runtime hash and library commitments). A new graph needs its own evidence.
// Build 13 retains the checked snapshot runtime, ABI and storage layout of the 9e6c donor.
// CW-235: the active CW-233 refresh receipts and stored owner envelopes match (reports/cw-235-native-pool-refresh.json).
export const usesTransactionScopedPoolSnapshots = (candidate: Readonly<{ graph: string; packageSha256: string }>): boolean =>
  [STAGED_BUILD13_DEX_CANDIDATE, CW235_DESKTOP_RELEASE.dex].some(exact =>
    candidate.graph === exact.graph && candidate.packageSha256 === exact.packageSha256);
