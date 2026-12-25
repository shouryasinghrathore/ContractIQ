import { integerSetting } from '../config/runtime-config';

export const RAG_OPTIONS = Symbol('RAG_OPTIONS');

export interface RagOptions {
  readonly model: 'openai/gpt-oss-20b' | 'openai/gpt-oss-120b';
  readonly contextTokenBudget: number;
  readonly timeoutMs: number;
}

export function readRagOptions(env: NodeJS.ProcessEnv): RagOptions {
  const model = env.GROQ_MODEL?.trim() ?? 'openai/gpt-oss-20b';
  if (model !== 'openai/gpt-oss-20b' && model !== 'openai/gpt-oss-120b') {
    throw new Error(
      'GROQ_MODEL must be openai/gpt-oss-20b or openai/gpt-oss-120b',
    );
  }
  return {
    model,
    contextTokenBudget: integerSetting(
      'RAG_CONTEXT_TOKEN_BUDGET',
      3_000,
      256,
      6_000,
      env,
    ),
    timeoutMs: integerSetting('GROQ_TIMEOUT_MS', 10_000, 1, 60_000, env),
  };
}
