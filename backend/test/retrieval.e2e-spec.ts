import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { legacyTestModule } from './fixtures/test-app';
import { OFFLINE_OWNER } from '../src/documents/in-memory-document.repository';
import {
  EMBEDDING_PROVIDER,
  EmbeddingRateLimitError,
  type EmbeddingProvider,
} from '../src/indexing/embedding.provider';
import {
  INDEXING_OPTIONS,
  readIndexingOptions,
} from '../src/indexing/indexing-config';
import {
  VECTOR_REPOSITORY,
  VectorRateLimitError,
  type VectorMatch,
  type VectorRepository,
} from '../src/indexing/vector.repository';
import { RETRIEVAL_OPTIONS } from '../src/retrieval/retrieval-config';

describe('Semantic retrieval HTTP API', () => {
  const documentId = randomUUID();
  const embedding = Array<number>(768).fill(0.25);
  const high: VectorMatch = {
    text: 'Payment is due within 30 days.',
    score: 0.83,
    documentId,
    documentTitle: 'Agreement',
    chunkId: randomUUID(),
    chunkIndex: 0,
    pageNumber: 2,
  };
  const low: VectorMatch = {
    text: 'The agreement renews yearly.',
    score: 0.18,
    documentId,
    documentTitle: 'Agreement',
    chunkId: randomUUID(),
    chunkIndex: 1,
  };
  const embedQuery = jest.fn<
    ReturnType<EmbeddingProvider['embedQuery']>,
    Parameters<EmbeddingProvider['embedQuery']>
  >();
  const search = jest.fn<
    ReturnType<VectorRepository['search']>,
    Parameters<VectorRepository['search']>
  >();
  let app: INestApplication<App>;

  beforeEach(async () => {
    embedQuery.mockReset().mockResolvedValue(embedding);
    search.mockReset().mockResolvedValue([high, low]);
    const module = await legacyTestModule(true)
      .overrideProvider(INDEXING_OPTIONS)
      .useValue(readIndexingOptions({}))
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue({ embedQuery })
      .overrideProvider(VECTOR_REPOSITORY)
      .useValue({ prepare: jest.fn().mockResolvedValue(undefined), search })
      .overrideProvider(RETRIEVAL_OPTIONS)
      .useValue({ topK: 5, minScore: 0.2 })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('uses topK and a document ID filter and returns ranked source chunks', async () => {
    await request(app.getHttpServer())
      .post('/retrieval/search')
      .send({
        query: '  When is payment due? ',
        strategy: 'semantic',
        topK: 2,
        documentId: documentId.toUpperCase(),
        minScore: -1,
      })
      .expect(200, { results: [high, low] });
    expect(embedQuery.mock.calls).toEqual([['When is payment due?']]);
    expect(search.mock.calls).toEqual([
      [{ embedding, topK: 2, documentId }, OFFLINE_OWNER],
    ]);
  });

  it('applies configured defaults and lets a request override the score threshold', async () => {
    const server = app.getHttpServer();
    await request(server)
      .post('/retrieval/search')
      .send({ strategy: 'semantic', query: 'Payment' })
      .expect(200, { results: [high] });
    expect(search.mock.calls[0]).toEqual([
      { embedding, topK: 5, documentId: undefined },
      OFFLINE_OWNER,
    ]);
    await request(server)
      .post('/retrieval/search')
      .send({ strategy: 'semantic', query: 'Payment', minScore: 0.83 })
      .expect(200, { results: [high] });
    await request(server)
      .post('/retrieval/search')
      .send({
        strategy: 'semantic',
        query: 'Payment',
        minScore: 0.9,
        documentId,
      })
      .expect(200, { results: [] });
    expect(search).toHaveBeenCalledTimes(3);
  });

  it('returns empty results without re-querying an unfiltered index', async () => {
    search.mockResolvedValue([]);
    await request(app.getHttpServer())
      .post('/retrieval/search')
      .send({ strategy: 'semantic', query: 'Payment' })
      .expect(200, { results: [] });
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('allows for visibility delays with one extra filtered search and the same embedding', async () => {
    search.mockResolvedValueOnce([]).mockResolvedValueOnce([high]);
    await request(app.getHttpServer())
      .post('/retrieval/search')
      .send({ strategy: 'semantic', query: 'Payment', documentId })
      .expect(200, { results: [high] });
    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls[1][0].embedding).toBe(
      search.mock.calls[0][0].embedding,
    );
    expect(embedQuery).toHaveBeenCalledTimes(1);
  });

  it('returns an empty result if the filtered index still has no matches after the retry', async () => {
    search.mockResolvedValue([]);
    await request(app.getHttpServer())
      .post('/retrieval/search')
      .send({
        strategy: 'semantic',
        query: 'Payment',
        documentId: randomUUID(),
      })
      .expect(200, { results: [] });
    expect(search).toHaveBeenCalledTimes(2);
    expect(embedQuery).toHaveBeenCalledTimes(1);
  });

  it.each([
    {},
    { query: ' \t ' },
    { query: 42 },
    { query: 'x'.repeat(1001) },
    { query: 'Payment', topK: '5' },
    { query: 'Payment', topK: 51 },
    { query: 'Payment', documentId: 'invalid' },
    { query: 'Payment', minScore: 1.1 },
    { query: 'Payment', minScore: null },
    { query: 'Payment', unexpected: true },
  ])(
    'rejects invalid search input before contacting providers',
    async (input) => {
      await request(app.getHttpServer())
        .post('/retrieval/search')
        .send(input)
        .expect(400);
      expect(embedQuery).not.toHaveBeenCalled();
      expect(search).not.toHaveBeenCalled();
    },
  );

  it.each([
    [new Error('Private provider details'), 502],
    [new EmbeddingRateLimitError(), 503],
    [new DOMException('Request timed out', 'TimeoutError'), 504],
  ] as const)(
    'handles embedding provider errors without exposing original messages',
    async (error, status) => {
      embedQuery.mockRejectedValueOnce(error);
      const response = await request(app.getHttpServer())
        .post('/retrieval/search')
        .send({ strategy: 'semantic', query: 'Payment' })
        .expect(status);
      expect(response.text).not.toContain(error.message);
      expect(search).not.toHaveBeenCalled();
    },
  );

  it.each([
    [new Error('Upstream API failure'), 502],
    [new VectorRateLimitError(), 503],
    [
      new Error('Wrapped timeout', {
        cause: new DOMException('Timeout', 'TimeoutError'),
      }),
      504,
    ],
  ] as const)(
    'handles index provider errors without exposing original messages',
    async (error, status) => {
      search.mockRejectedValueOnce(error);
      const response = await request(app.getHttpServer())
        .post('/retrieval/search')
        .send({ strategy: 'semantic', query: 'Payment' })
        .expect(status);
      expect(response.text).not.toContain(error.message);
    },
  );
});
