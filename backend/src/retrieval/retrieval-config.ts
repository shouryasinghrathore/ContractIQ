import { integerSetting } from '../config/runtime-config';

export const RETRIEVAL_OPTIONS = Symbol('RETRIEVAL_OPTIONS');
export const MAX_TOP_K = 50;

export interface RetrievalOptions {
  readonly topK: number;
  readonly minScore?: number;
}

export function readRetrievalOptions(env: NodeJS.ProcessEnv): RetrievalOptions {
  const topK = integerSetting('RETRIEVAL_TOP_K', 5, 1, MAX_TOP_K, env);
  const rawMinScore = env.RETRIEVAL_MIN_SCORE?.trim();
  if (!rawMinScore) {
    return { topK };
  }
  const minScore = Number(rawMinScore);
  if (!Number.isFinite(minScore) || minScore < -1 || minScore > 1) {
    throw new Error('RETRIEVAL_MIN_SCORE must be a number from -1 to 1');
  }
  return { topK, minScore };
}
