import {
  HumanMessage,
  SystemMessage,
  isAIMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { ChatGroq } from '@langchain/groq';
import { setTimeout as delay } from 'node:timers/promises';
import {
  LlmProviderError,
  type GenerationResult,
  type LlmProvider,
  type RagPrompt,
} from './llm.provider';
import { generatedAnswerSchema } from './rag-answer';
import type { RagOptions } from './rag-config';

export class GroqLlmProvider implements LlmProvider {
  private readonly structuredModel?: {
    invoke(
      messages: BaseMessage[],
      options: { signal: AbortSignal },
    ): Promise<{ raw: BaseMessage; parsed: unknown }>;
  };

  constructor(
    apiKey: string | undefined,
    private readonly options: RagOptions,
    private readonly maxAttempts = 3,
  ) {
    if (!apiKey) return;

    // This app records numeric metrics only. Disable environment-driven payload tracing.
    process.env.LANGCHAIN_VERBOSE = 'false';
    process.env.LANGCHAIN_TRACING = 'false';
    process.env.LANGCHAIN_TRACING_V2 = 'false';
    process.env.LANGSMITH_TRACING = 'false';
    process.env.LANGSMITH_TRACING_V2 = 'false';
    const chat = new ChatGroq({
      apiKey,
      model: options.model,
      temperature: 0,
      reasoningEffort: 'low',
      maxTokens: 1_024,
      timeout: options.timeoutMs,
      maxRetries: 0,
    });
    chat.client.logLevel = 'off';
    this.structuredModel = chat.withStructuredOutput(generatedAnswerSchema, {
      method: 'jsonSchema',
      name: 'contract_answer',
      includeRaw: true,
    });
  }

  async generate(prompt: RagPrompt): Promise<GenerationResult> {
    if (!this.structuredModel) {
      throw new LlmProviderError('unavailable');
    }
    const messages = [
      new SystemMessage(prompt.system),
      new HumanMessage(prompt.user),
    ];

    for (let attempt = 0; ; attempt++) {
      const signal = AbortSignal.timeout(this.options.timeoutMs);
      try {
        const { parsed, raw } = await this.structuredModel.invoke(messages, {
          signal,
        });
        const usage = isAIMessage(raw) ? raw.usage_metadata : undefined;
        return {
          output: parsed,
          usage:
            usage &&
            [usage.input_tokens, usage.output_tokens, usage.total_tokens].every(
              Number.isSafeInteger,
            )
              ? {
                  inputTokens: usage.input_tokens,
                  outputTokens: usage.output_tokens,
                  totalTokens: usage.total_tokens,
                }
              : undefined,
        };
      } catch (error) {
        const { name, status } = (error ?? {}) as {
          name?: unknown;
          status?: unknown;
        };
        const timedOut =
          signal.aborted ||
          name === 'APIConnectionTimeoutError' ||
          name === 'TimeoutError' ||
          status === 408 ||
          status === 504;
        const transient =
          timedOut ||
          name === 'APIConnectionError' ||
          status === 429 ||
          (typeof status === 'number' && status >= 500 && status < 600);
        if (!transient || attempt + 1 >= this.maxAttempts) {
          throw new LlmProviderError(
            timedOut ? 'timeout' : status === 429 ? 'unavailable' : 'upstream',
            transient,
          );
        }
        await delay(250 * 2 ** attempt);
      }
    }
  }
}
