import { Logger } from '@nestjs/common';
import {
  LlmProviderError,
  type GenerationResult,
  type LlmProvider,
  type RagPrompt,
} from './llm.provider';

/** Fail over per request; never retry retrieval or permanently switch providers. */
export class FallbackLlmProvider implements LlmProvider {
  private readonly logger = new Logger(FallbackLlmProvider.name);

  constructor(
    private readonly primary: LlmProvider,
    private readonly secondary: LlmProvider,
  ) {}

  async generate(prompt: RagPrompt): Promise<GenerationResult> {
    try {
      return await this.primary.generate(prompt);
    } catch (error) {
      if (!(error instanceof LlmProviderError) || !error.fallbackEligible) {
        throw error;
      }
      // Never log the prompt, provider response, API key or raw error.
      this.logger.warn({ event: 'rag.llm_fallback', reason: error.kind });
      return this.secondary.generate(prompt);
    }
  }
}
