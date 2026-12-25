import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  DOCUMENT_REPOSITORY,
  type DocumentRepository,
} from '../documents/document.repository';
import type {
  IndexingCheckpoint,
  IndexingFailure,
  IndexingStatus,
} from '../documents/document-storage.types';
import {
  EMBEDDING_PROVIDER,
  EmbeddingRateLimitError,
  InvalidEmbeddingError,
  type EmbeddingProvider,
} from './embedding.provider';
import { INDEXING_OPTIONS, type IndexingOptions } from './indexing-config';
import {
  VECTOR_REPOSITORY,
  VectorIndexMismatchError,
  VectorRateLimitError,
  VectorRecordTooLargeError,
  VectorSearchDisabledError,
  type VectorRepository,
} from './vector.repository';

@Injectable()
export class IndexingService {
  private readonly logger = new Logger(IndexingService.name);

  constructor(
    @Inject(EMBEDDING_PROVIDER)
    private readonly embeddings: Pick<EmbeddingProvider, 'embedDocuments'>,
    @Inject(VECTOR_REPOSITORY)
    private readonly vectors: Pick<VectorRepository, 'prepare' | 'upsert'>,
    @Inject(INDEXING_OPTIONS) private readonly options: IndexingOptions,
    @Inject(DOCUMENT_REPOSITORY) private readonly documents: DocumentRepository,
  ) {}

  async getStatus(id: string, ownerId: string): Promise<IndexingStatus> {
    const row = await this.documents.read(id, ownerId);
    if (!row) throw new NotFoundException('Document not found');
    return row.checkpoint.status;
  }

  async index(id: string, ownerId: string): Promise<IndexingStatus> {
    const token = randomUUID();
    const row = await this.documents.claim(id, ownerId, 'index', token);
    if (!row) return this.getStatus(id, ownerId);
    const { document, chunks } = row;
    let progress = row.checkpoint;
    const indexName = process.env.PINECONE_INDEX?.trim() || undefined;
    const configuration = JSON.stringify([
      indexName,
      this.options.model,
      this.options.dimensions,
    ]);
    const persist = async (next: IndexingCheckpoint) => {
      if (!(await this.documents.checkpoint(id, ownerId, token, next))) {
        throw new ConflictException('Document operation lease changed');
      }
      progress = next;
    };
    const started = performance.now();
    let batches = 0;
    let failure: IndexingFailure = 'vector_write_failed';
    try {
      if (progress.configuration && progress.configuration !== configuration) {
        throw new VectorIndexMismatchError();
      }
      if (!chunks.length) {
        failure = 'no_chunks';
        throw new Error('Document has no chunks');
      }
      await this.vectors.prepare();
      const { documentId, indexedChunks, totalChunks } = progress.status;
      await persist({
        ...progress,
        configuration,
        ...(indexName ? { indexName } : {}),
        status: { documentId, indexedChunks, totalChunks, status: 'pending' },
      });
      while (progress.status.indexedChunks < chunks.length) {
        const offset = progress.status.indexedChunks;
        failure = 'embedding_failed';
        if (!progress.unconfirmedEmbeddings) {
          const texts = chunks
            .slice(offset, offset + this.options.batchSize)
            .map(({ text }) => text);
          const embeddings = await this.embeddings.embedDocuments(
            texts,
            document.title,
          );
          if (
            embeddings.length !== texts.length ||
            embeddings.some(
              (vector) =>
                vector.length !== this.options.dimensions ||
                !vector.every(Number.isFinite),
            )
          ) {
            throw new InvalidEmbeddingError();
          }
          // Persist before writing to Pinecone so even a lost response can be replayed.
          await persist({ ...progress, unconfirmedEmbeddings: embeddings });
        } else {
          await persist(progress);
        }
        const embeddings = progress.unconfirmedEmbeddings!;
        const records = chunks
          .slice(offset, offset + embeddings.length)
          .map(
            ({ chunkId, documentId, chunkIndex, text, pageNumber }, index) => ({
              chunkId,
              documentId,
              chunkIndex,
              text,
              documentTitle: document.title,
              embedding: embeddings[index],
              ...(pageNumber === undefined ? {} : { pageNumber }),
            }),
          );
        failure = 'vector_write_failed';
        await this.vectors.upsert(records, ownerId);
        await persist({
          configuration,
          ...(indexName ? { indexName } : {}),
          status: {
            ...progress.status,
            indexedChunks: offset + records.length,
          },
        });
        batches++;
      }
      await persist({
        ...progress,
        status: { ...progress.status, status: 'indexed' },
      });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      if (error instanceof EmbeddingRateLimitError)
        failure = 'embedding_rate_limited';
      else if (error instanceof InvalidEmbeddingError)
        failure = 'invalid_embeddings';
      else if (error instanceof VectorIndexMismatchError)
        failure = 'index_mismatch';
      else if (error instanceof VectorRateLimitError)
        failure = 'vector_rate_limited';
      else if (error instanceof VectorRecordTooLargeError)
        failure = 'vector_record_too_large';
      else if (error instanceof VectorSearchDisabledError)
        failure = 'vector_search_disabled';
      await persist({
        ...progress,
        status: { ...progress.status, status: 'failed', error: failure },
      });
    } finally {
      await this.documents.release(id, ownerId, token);
    }
    this.logger.log({
      event: 'document.index',
      documentId: id,
      status: progress.status.status,
      indexedChunks: progress.status.indexedChunks,
      batches,
      durationMs: Math.round(performance.now() - started),
      error: progress.status.error,
    });
    return progress.status;
  }
}
