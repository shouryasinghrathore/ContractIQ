import {
  BadGatewayException,
  GatewayTimeoutException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import {
  EMBEDDING_PROVIDER,
  EmbeddingRateLimitError,
  type EmbeddingProvider,
} from '../indexing/embedding.provider';
import {
  VECTOR_REPOSITORY,
  VectorIndexMismatchError,
  VectorRateLimitError,
  VectorSearchDisabledError,
  type VectorMatch,
  type VectorRepository,
} from '../indexing/vector.repository';

@Injectable()
export class SemanticSearchService {
  constructor(
    @Inject(EMBEDDING_PROVIDER)
    private readonly embeddings: Pick<EmbeddingProvider, 'embedQuery'>,
    @Inject(VECTOR_REPOSITORY)
    private readonly vectors: Pick<VectorRepository, 'prepare' | 'search'>,
  ) {}

  async search(
    text: string,
    ownerId: string,
    options: {
      topK: number;
      documentId?: string;
      minScore?: number;
      retryScopedMiss: boolean;
    },
  ): Promise<VectorMatch[]> {
    const { topK, documentId, minScore, retryScopedMiss } = options;
    try {
      await this.vectors.prepare();
      const embedding = await this.embeddings.embedQuery(text);
      const query = { embedding, topK, documentId };
      let results = await this.vectors.search(query, ownerId);
      // Give newly acknowledged writes a chance to become visible without re-embedding.
      if (retryScopedMiss && documentId && results.length === 0) {
        await delay(500);
        results = await this.vectors.search(query, ownerId);
      }
      return minScore === undefined
        ? results
        : results.filter(({ score }) => score >= minScore);
    } catch (error) {
      if (error instanceof VectorSearchDisabledError) {
        throw new ServiceUnavailableException(error.message);
      }
      if (isTimeout(error)) {
        throw new GatewayTimeoutException('A retrieval provider timed out');
      }
      if (
        error instanceof EmbeddingRateLimitError ||
        error instanceof VectorRateLimitError
      ) {
        throw new ServiceUnavailableException(
          'Retrieval provider rate limit reached',
        );
      }
      if (error instanceof VectorIndexMismatchError) {
        throw new ServiceUnavailableException(
          'The retrieval index is unavailable',
        );
      }
      throw new BadGatewayException('A retrieval provider returned an error');
    }
  }
}

function isTimeout(error: unknown): boolean {
  // SDKs can wrap the original fetch timeout in a connection or retry error.
  for (
    let depth = 0;
    depth < 4 && typeof error === 'object' && error !== null;
    depth++
  ) {
    const { name, code, status, cause } = error as {
      name?: unknown;
      code?: unknown;
      status?: unknown;
      cause?: unknown;
    };
    if (
      name === 'TimeoutError' ||
      name === 'AbortError' ||
      name === 'PineconeTimeoutError' ||
      code === 'UND_ERR_CONNECT_TIMEOUT' ||
      code === 'UND_ERR_HEADERS_TIMEOUT' ||
      code === 'UND_ERR_BODY_TIMEOUT' ||
      status === 408 ||
      status === 504
    ) {
      return true;
    }
    error = cause;
  }
  return false;
}
