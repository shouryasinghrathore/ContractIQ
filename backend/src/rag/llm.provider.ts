export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

export interface RagPrompt {
  readonly system: string;
  readonly user: string;
}

export interface GenerationResult {
  readonly output: unknown;
  readonly usage?: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly totalTokens: number;
  };
}

export interface LlmProvider {
  generate(prompt: RagPrompt): Promise<GenerationResult>;
}

export class LlmProviderError extends Error {
  constructor(
    readonly kind: 'timeout' | 'unavailable' | 'upstream',
    readonly fallbackEligible = kind !== 'upstream',
  ) {
    super('Generation provider failed');
  }
}
