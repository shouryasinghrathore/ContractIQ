import { integerSetting } from '../config/runtime-config';
import { MAX_TOP_K } from './retrieval-config';

export const RANKING_OPTIONS = Symbol('RANKING_OPTIONS');
export const RETRIEVAL_STRATEGIES = ['semantic', 'keyword', 'hybrid'] as const;
export type RetrievalStrategy = (typeof RETRIEVAL_STRATEGIES)[number];

export interface RankingOptions {
  readonly candidateCount: number;
  readonly rrfConstant: number;
  readonly rerankEnabled: boolean;
  readonly rerankMaxCandidates: number;
}

export function readRankingOptions(env: NodeJS.ProcessEnv): RankingOptions {
  const rerankEnabled = env.RETRIEVAL_RERANK_ENABLED?.trim() ?? 'false';
  if (rerankEnabled !== 'true' && rerankEnabled !== 'false') {
    throw new Error('RETRIEVAL_RERANK_ENABLED must be true or false');
  }
  return {
    candidateCount: integerSetting(
      'RETRIEVAL_CANDIDATE_COUNT',
      20,
      1,
      MAX_TOP_K,
      env,
    ),
    rrfConstant: integerSetting('RETRIEVAL_RRF_CONSTANT', 60, 1, 1000, env),
    rerankEnabled: rerankEnabled === 'true',
    rerankMaxCandidates: integerSetting(
      'RETRIEVAL_RERANK_MAX_CANDIDATES',
      10,
      1,
      MAX_TOP_K,
      env,
    ),
  };
}
