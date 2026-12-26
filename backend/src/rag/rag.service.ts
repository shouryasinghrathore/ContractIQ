import {
  BadGatewayException,
  GatewayTimeoutException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { RetrievalService } from '../retrieval/retrieval.service';
import type { AskDto } from './ask.dto';
import {
  LLM_PROVIDER,
  LlmProviderError,
  type GenerationResult,
  type LlmProvider,
  type RagPrompt,
} from './llm.provider';
import {
  generatedAnswerSchema,
  verifiedExcerpt,
  type RagAnswer,
  type VerifiedCitation,
} from './rag-answer';
import { RAG_OPTIONS, type RagOptions } from './rag-config';
import { buildRagContext } from './rag-context';

@Injectable()
export class RagService {
  private readonly logger = new Logger(RagService.name);

  constructor(
    @Inject(RetrievalService)
    private readonly retrieval: Pick<RetrievalService, 'search'>,
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
    @Inject(RAG_OPTIONS) private readonly options: RagOptions,
  ) {}

  async ask(input: AskDto, ownerId: string): Promise<RagAnswer> {
    const question = input.question.trim();
    let status: RagAnswer['status'] | 'error' = 'error';
    let retrievalMs = 0;
    let generationMs: number | undefined;
    let usage: GenerationResult['usage'];
    const retrievalStart = performance.now();

    try {
      const { results } = await this.retrieval
        .search(
          {
            query: question,
            documentId: input.documentId,
            topK: input.topK,
            strategy: input.strategy,
          },
          ownerId,
        )
        .finally(() => {
          retrievalMs = Math.round(performance.now() - retrievalStart);
        });
      const context = buildRagContext(
        question,
        results,
        this.options.contextTokenBudget,
      );
      if (!context.sources.size) {
        status = 'insufficient_context';
        return { status, answer: null, citations: [] };
      }

      const generationStart = performance.now();
      const generated = await this.generate(context.prompt).finally(() => {
        generationMs = Math.round(performance.now() - generationStart);
      });
      usage = generated.usage;
      const parsed = generatedAnswerSchema.safeParse(generated.output);
      if (!parsed.success) {
        throw new BadGatewayException(
          'The generation provider returned an invalid response',
        );
      }

      const answer = parsed.data.answer?.trim();
      status = 'insufficient_context';
      if (
        parsed.data.status === 'insufficient_context' ||
        !answer ||
        !parsed.data.citations.length
      ) {
        return { status, answer: null, citations: [] };
      }

      const citations: VerifiedCitation[] = [];
      for (const { sourceId, excerpt } of parsed.data.citations) {
        const source = context.sources.get(sourceId);
        if (!source) {
          return { status, answer: null, citations: [] };
        }
        const originalExcerpt = verifiedExcerpt(source.text, excerpt);
        if (!originalExcerpt) {
          return { status, answer: null, citations: [] };
        }
        const { documentId, documentTitle, chunkId, pageNumber } = source;
        citations.push({
          documentId,
          documentTitle,
          chunkId,
          ...(pageNumber === undefined ? {} : { pageNumber }),
          excerpt: originalExcerpt,
        });
      }
      status = 'answered';
      return { status, answer, citations };
    } finally {
      this.logger.log({
        event: 'rag.ask',
        status,
        retrievalMs,
        generationMs,
        inputTokens: usage?.inputTokens,
        outputTokens: usage?.outputTokens,
        totalTokens: usage?.totalTokens,
      });
    }
  }

  private async generate(prompt: RagPrompt): Promise<GenerationResult> {
    try {
      return await this.llm.generate(prompt);
    } catch (error) {
      if (error instanceof LlmProviderError) {
        if (error.kind === 'timeout') {
          throw new GatewayTimeoutException(
            'The generation provider timed out',
          );
        }
        if (error.kind === 'unavailable') {
          throw new ServiceUnavailableException(
            'The generation provider is unavailable',
          );
        }
      }
      throw new BadGatewayException(
        'The generation provider returned an error',
      );
    }
  }
}
