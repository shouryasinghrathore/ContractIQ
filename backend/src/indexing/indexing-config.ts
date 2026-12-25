import { integerSetting } from '../config/runtime-config';

export const INDEXING_OPTIONS = Symbol('INDEXING_OPTIONS');

type EmbeddingModel = 'gemini-embedding-001' | 'gemini-embedding-2';

export interface IndexingOptions {
  readonly model: EmbeddingModel;
  readonly dimensions: number;
  readonly batchSize: number;
  readonly timeoutMs: number;
}

export function requiredEnv(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) {
    throw new Error(`${key} is required`);
  }
  return value;
}

export function readIndexingOptions(env: NodeJS.ProcessEnv): IndexingOptions {
  const model = env.EMBEDDING_MODEL?.trim() ?? 'gemini-embedding-001';
  if (model !== 'gemini-embedding-001' && model !== 'gemini-embedding-2') {
    throw new Error(
      'EMBEDDING_MODEL must be gemini-embedding-001 or gemini-embedding-2',
    );
  }
  return {
    model,
    dimensions: integerSetting('EMBEDDING_DIMENSIONS', 768, 128, 3072, env),
    batchSize: integerSetting('EMBEDDING_BATCH_SIZE', 16, 1, 100, env),
    timeoutMs: integerSetting('EMBEDDING_TIMEOUT_MS', 10_000, 1, 60_000, env),
  };
}
