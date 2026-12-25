import {
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  DOCUMENT_REPOSITORY,
  type DocumentRepository,
} from '../documents/document.repository';
import type { VectorMatch } from '../indexing/vector.repository';
import { KeywordSearchService } from './keyword-search.service';
import { RANKING_OPTIONS, type RankingOptions } from './ranking-config';
import { reciprocalRankFusion } from './reciprocal-rank-fusion';
import { RERANKER_PROVIDER, type RerankerProvider } from './reranker.provider';
import { RETRIEVAL_OPTIONS, type RetrievalOptions } from './retrieval-config';
import type { SearchDto } from './search.dto';
import { SemanticSearchService } from './semantic-search.service';

@Injectable()
export class RetrievalService {
  private readonly logger = new Logger(RetrievalService.name);

  constructor(
    private readonly semantic: SemanticSearchService,
    @Inject(KeywordSearchService)
    private readonly keyword: Pick<KeywordSearchService, 'search'>,
    @Inject(RETRIEVAL_OPTIONS) private readonly options: RetrievalOptions,
    @Inject(RANKING_OPTIONS) private readonly ranking: RankingOptions,
    @Inject(RERANKER_PROVIDER) private readonly reranker: RerankerProvider,
    @Inject(DOCUMENT_REPOSITORY)
    private readonly documents: Pick<
      DocumentRepository,
      'activeIds' | 'resolveMatches'
    >,
  ) {}

  async search(
    input: SearchDto,
    ownerId: string,
  ): Promise<{ results: VectorMatch[] }> {
    const strategy = input.strategy ?? 'semantic';
    const rerank = input.rerank ?? this.ranking.rerankEnabled;
    const topK = input.topK ?? this.options.topK;
    const candidateCount =
      strategy === 'hybrid' || rerank
        ? Math.max(topK, this.ranking.candidateCount)
        : topK;
    const text = input.query.trim();
    const documentId = input.documentId?.toLowerCase();
    const minScore = input.minScore ?? this.options.minScore;
    const started = performance.now();
    let retrievalMs: number | undefined;
    let rerankingMs: number | undefined;

    try {
      if (
        documentId &&
        !(await this.documents.activeIds(ownerId, [documentId])).includes(
          documentId,
        )
      ) {
        throw new NotFoundException('Document not found');
      }
      let candidates: VectorMatch[];
      switch (strategy) {
        case 'keyword':
          candidates = await this.searchKeyword(
            text,
            candidateCount,
            documentId,
            ownerId,
          );
          break;
        case 'hybrid':
          candidates = await this.searchHybrid(
            text,
            candidateCount,
            documentId,
            minScore,
            ownerId,
          );
          break;
        case 'semantic':
          candidates = await this.semantic.search(text, ownerId, {
            topK: candidateCount,
            documentId,
            minScore,
            retryScopedMiss: true,
          });
          break;
      }
      candidates = await this.documents.resolveMatches(
        ownerId,
        documentId
          ? candidates.filter((match) => match.documentId === documentId)
          : candidates,
      );
      retrievalMs = Math.round(performance.now() - started);
      if (
        rerank &&
        candidates.length > 1 &&
        this.ranking.rerankMaxCandidates > 1
      ) {
        const rerankStart = performance.now();
        candidates = await this.rerank(text, candidates);
        rerankingMs = Math.round(performance.now() - rerankStart);
      }
      return { results: candidates.slice(0, topK) };
    } finally {
      this.logger.log({
        event: 'retrieval.search',
        strategy,
        retrievalMs: retrievalMs ?? Math.round(performance.now() - started),
        rerankingMs,
      });
    }
  }

  private async searchHybrid(
    text: string,
    topK: number,
    documentId: string | undefined,
    minScore: number | undefined,
    ownerId: string,
  ): Promise<VectorMatch[]> {
    const [keyword, semantic] = await Promise.allSettled([
      this.searchKeyword(text, topK, documentId, ownerId),
      this.semantic.search(text, ownerId, {
        topK,
        documentId,
        minScore,
        retryScopedMiss: false,
      }),
    ]);
    const rankings = [
      keyword.status === 'fulfilled' ? keyword.value : [],
      semantic.status === 'fulfilled' ? semantic.value : [],
    ];
    if (keyword.status === 'rejected' || semantic.status === 'rejected') {
      if (rankings.every((ranking) => ranking.length === 0)) {
        const error: unknown =
          semantic.status === 'rejected'
            ? semantic.reason
            : keyword.status === 'rejected'
              ? keyword.reason
              : undefined;
        throw error instanceof HttpException
          ? error
          : new ServiceUnavailableException('Hybrid retrieval is unavailable');
      }
      this.logger.warn({
        event: 'retrieval.hybrid_degraded',
        failed: keyword.status === 'rejected' ? 'keyword' : 'semantic',
      });
    }
    return reciprocalRankFusion(rankings, this.ranking.rrfConstant);
  }

  private async searchKeyword(
    text: string,
    topK: number,
    documentId: string | undefined,
    ownerId: string,
  ): Promise<VectorMatch[]> {
    try {
      return await this.keyword.search(text, topK, documentId, ownerId);
    } catch {
      throw new ServiceUnavailableException('Keyword retrieval is unavailable');
    }
  }

  private async rerank(
    text: string,
    matches: VectorMatch[],
  ): Promise<VectorMatch[]> {
    const head = matches.slice(0, this.ranking.rerankMaxCandidates);
    const byId = new Map(head.map((match) => [match.chunkId, match]));
    try {
      const ordered = await this.reranker.rerank(
        text,
        head.map(({ chunkId, text }) => ({ chunkId, text })),
      );
      if (
        ordered.length !== head.length ||
        new Set(ordered).size !== head.length ||
        ordered.some((id) => !byId.has(id))
      ) {
        throw new Error(
          'Reranker did not return a permutation of the candidates',
        );
      }
      return [
        ...ordered.map((id) => byId.get(id)!),
        ...matches.slice(head.length),
      ];
    } catch {
      this.logger.warn({ event: 'retrieval.rerank_fallback' });
      return matches;
    }
  }
}
