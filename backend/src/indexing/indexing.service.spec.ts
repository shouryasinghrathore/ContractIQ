import { Logger } from '@nestjs/common';
import type { DocumentChunk, DocumentSummary } from '../documents/document';
import {
  InMemoryDocumentRepository,
  OFFLINE_OWNER,
} from '../documents/in-memory-document.repository';
import type { EmbeddingProvider } from './embedding.provider';
import { readIndexingOptions } from './indexing-config';
import { IndexingService } from './indexing.service';
import {
  VectorIndexMismatchError,
  VectorSearchDisabledError,
  type VectorRepository,
} from './vector.repository';

describe('IndexingService', () => {
  const options = readIndexingOptions({ EMBEDDING_DIMENSIONS: '128' });
  const document: DocumentSummary = {
    id: 'document-1',
    title: 'Agreement',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const chunks: DocumentChunk[] = [
    {
      documentId: document.id,
      chunkId: 'chunk-1',
      chunkIndex: 0,
      text: 'Payment within 30 days.',
      createdAt: document.createdAt,
    },
  ];
  let embeddings: jest.Mocked<Pick<EmbeddingProvider, 'embedDocuments'>>;
  let vectors: jest.Mocked<Pick<VectorRepository, 'prepare' | 'upsert'>>;
  let service: IndexingService;

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    embeddings = {
      embedDocuments: jest.fn().mockResolvedValue([Array<number>(128).fill(1)]),
    };
    vectors = {
      prepare: jest.fn().mockResolvedValue(undefined),
      upsert: jest.fn().mockResolvedValue(undefined),
    };
    const documents = new InMemoryDocumentRepository();
    await documents.save(
      { ...document, content: chunks[0].text },
      chunks,
      OFFLINE_OWNER,
    );
    service = new IndexingService(embeddings, vectors, options, documents);
  });
  afterEach(() => jest.restoreAllMocks());

  it('keeps a batch pending until the upsert succeeds and coalesces concurrent attempts', async () => {
    let markStarted!: () => void;
    let acknowledge!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const acknowledged = new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    vectors.upsert.mockImplementationOnce(() => {
      markStarted();
      return acknowledged;
    });

    const first = service.index(document.id, OFFLINE_OWNER);
    await started;
    expect(await service.getStatus(document.id, OFFLINE_OWNER)).toMatchObject({
      status: 'pending',
      indexedChunks: 0,
    });
    await expect(
      service.index(document.id, OFFLINE_OWNER),
    ).resolves.toMatchObject({
      status: 'pending',
    });
    expect(vectors.upsert.mock.calls).toHaveLength(1);

    acknowledge();
    await expect(first).resolves.toMatchObject({
      status: 'indexed',
      indexedChunks: 1,
    });
  });

  it('fails before using Gemini when the index configuration does not match', async () => {
    vectors.prepare.mockRejectedValueOnce(new VectorIndexMismatchError());
    await expect(
      service.index(document.id, OFFLINE_OWNER),
    ).resolves.toMatchObject({
      status: 'failed',
      error: 'index_mismatch',
      indexedChunks: 0,
    });
    expect(embeddings.embedDocuments.mock.calls).toHaveLength(0);
    expect(vectors.upsert.mock.calls).toHaveLength(0);
  });

  it('rejects wrong dimensions from a replacement provider and regenerates on retry', async () => {
    embeddings.embedDocuments.mockResolvedValueOnce([[1, 2]]);
    await expect(
      service.index(document.id, OFFLINE_OWNER),
    ).resolves.toMatchObject({
      status: 'failed',
      error: 'invalid_embeddings',
    });
    expect(vectors.upsert.mock.calls).toHaveLength(0);
    await expect(
      service.index(document.id, OFFLINE_OWNER),
    ).resolves.toMatchObject({
      status: 'indexed',
    });
    expect(embeddings.embedDocuments.mock.calls).toHaveLength(2);
    expect(vectors.upsert.mock.calls).toHaveLength(1);
  });

  it('reports disabled vector search accurately and can index on a later retry', async () => {
    vectors.prepare.mockRejectedValueOnce(new VectorSearchDisabledError());
    await expect(
      service.index(document.id, OFFLINE_OWNER),
    ).resolves.toMatchObject({
      status: 'failed',
      error: 'vector_search_disabled',
      indexedChunks: 0,
    });
    expect(embeddings.embedDocuments).not.toHaveBeenCalled();
    expect(vectors.upsert).not.toHaveBeenCalled();
    await expect(
      service.index(document.id, OFFLINE_OWNER),
    ).resolves.toMatchObject({
      status: 'indexed',
      indexedChunks: 1,
    });
  });
});
