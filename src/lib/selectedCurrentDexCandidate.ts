import { selectCurrentDexCandidate } from './selectCurrentDexCandidate';

export { isFixedCurrentDexCandidate, selectCurrentDexCandidate } from './selectCurrentDexCandidate';
export const STAGED_SHARED_HISTORY_DEX_CANDIDATE = selectCurrentDexCandidate(import.meta.env.VITE_LOW_RPC_TRIAL, import.meta.env.VITE_CW235_DESKTOP);
