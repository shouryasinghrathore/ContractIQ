import { integerSetting } from '../config/runtime-config';
import { MAX_TOP_K } from './retrieval-config';

export const RANKING_OPTIONS = Symbol('RANKING_OPTIONS');
export const RETRIEVAL_STRATEGIES = ['semantic', 'keyword', 'hybrid'] as const;
export type RetrievalStrategy = (typeof RETRIEVAL_STRATEGIES)[number];
export const DEFAULT_RETRIEVAL_STRATEGY: RetrievalStrategy = 'hybrid';

export interface RankingOptions {
  readonly candidateCount: number;
  readonly rrfConstant: number;
}

export function readRankingOptions(env: NodeJS.ProcessEnv): RankingOptions {
  return {
    candidateCount: integerSetting(
      'RETRIEVAL_CANDIDATE_COUNT',
      20,
      1,
      MAX_TOP_K,
      env,
    ),
    rrfConstant: integerSetting('RETRIEVAL_RRF_CONSTANT', 60, 1, 1000, env),
  };
}
