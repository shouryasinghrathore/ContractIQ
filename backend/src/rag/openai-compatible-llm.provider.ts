import { z } from 'zod';
import { OPENROUTER_CHAT_URL, type FallbackOptions } from './fallback-config';
import {
  LlmProviderError,
  type GenerationResult,
  type LlmProvider,
  type RagPrompt,
} from './llm.provider';
import { generatedAnswerSchema } from './rag-answer';

const schema = z.toJSONSchema(generatedAnswerSchema, { target: 'draft-7' });
delete schema.$schema;

const completionSchema = z.object({
  choices: z.array(
    z.object({
      message: z.object({ content: z.string().nullable() }),
      finish_reason: z.string().optional(),
    }),
  ),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative(),
      completion_tokens: z.number().int().nonnegative(),
      total_tokens: z.number().int().nonnegative(),
    })
    .optional()
    .catch(undefined),
});

/** A single bounded call to an explicitly configured, JSON-schema-capable endpoint. */
export class OpenAiCompatibleLlmProvider implements LlmProvider {
  constructor(private readonly options: FallbackOptions) {}

  async generate(prompt: RagPrompt): Promise<GenerationResult> {
    const signal = AbortSignal.timeout(this.options.timeoutMs);
    try {
      const response = await fetch(this.options.url, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.options.model,
          temperature: 0,
          max_tokens: 1_024,
          stream: false,
          // A Groq outage should not be routed back to Groq via OpenRouter.
          // Require the upstream endpoint to support strict structured output.
          ...(this.options.url === OPENROUTER_CHAT_URL
            ? { provider: { require_parameters: true, ignore: ['groq'] } }
            : {}),
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'contract_answer', strict: true, schema },
          },
        }),
      });
      if (!response.ok) {
        throw new LlmProviderError(
          response.status === 408 || response.status === 504
            ? 'timeout'
            : response.status === 429
              ? 'unavailable'
              : 'upstream',
        );
      }
      const completion = completionSchema.safeParse(await response.json());
      if (!completion.success) throw new LlmProviderError('upstream');

      const choice = completion.data.choices[0];
      let output: unknown = null;
      if (choice?.message.content && choice.finish_reason !== 'length') {
        try {
          output = JSON.parse(choice.message.content) as unknown;
        } catch {
          // RagService uses the same schema/citation validation as for Groq.
        }
      }
      const usage = completion.data.usage;
      return {
        output,
        usage: usage
          ? {
              inputTokens: usage.prompt_tokens,
              outputTokens: usage.completion_tokens,
              totalTokens: usage.total_tokens,
            }
          : undefined,
      };
    } catch (error) {
      if (error instanceof LlmProviderError) throw error;
      throw new LlmProviderError(signal.aborted ? 'timeout' : 'upstream');
    }
  }
}
