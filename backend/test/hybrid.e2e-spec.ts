import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { legacyTestModule } from './fixtures/test-app';
import { OFFLINE_OWNER } from '../src/documents/in-memory-document.repository';
import type { Document, DocumentChunk } from '../src/documents/document';
import { EMBEDDING_PROVIDER } from '../src/indexing/embedding.provider';
import {
  INDEXING_OPTIONS,
  readIndexingOptions,
} from '../src/indexing/indexing-config';
import {
  VECTOR_REPOSITORY,
  type VectorMatch,
  type VectorRecord,
  type VectorRepository,
} from '../src/indexing/vector.repository';
import { LLM_PROVIDER } from '../src/rag/llm.provider';
import { KeywordSearchService } from '../src/retrieval/keyword-search.service';
import {
  RANKING_OPTIONS,
  readRankingOptions,
} from '../src/retrieval/ranking-config';
import { RETRIEVAL_OPTIONS } from '../src/retrieval/retrieval-config';
import { makePdf } from './fixtures/pdf';
import { searchStoredRecords } from './fixtures/pinecone-search';

describe('Hybrid retrieval HTTP API', () => {
  const embedding = Array<number>(768).fill(0.25);
  const embedQuery = jest.fn();
  const search = jest.fn<
    ReturnType<VectorRepository['search']>,
    Parameters<VectorRepository['search']>
  >();
  const upsert = jest.fn<
    ReturnType<VectorRepository['upsert']>,
    Parameters<VectorRepository['upsert']>
  >();
  const records = new Map<string, VectorRecord>();
  const searchKeywords = jest.fn<
    ReturnType<VectorRepository['searchKeywords']>,
    Parameters<VectorRepository['searchKeywords']>
  >();
  const generate = jest.fn();
  let app: INestApplication<App>;

  function remote(text: string, score: number): VectorMatch {
    return {
      text,
      score,
      documentId: randomUUID(),
      chunkId: randomUUID(),
      documentTitle: 'Archived agreement',
      chunkIndex: 0,
    };
  }

  async function uploadAgreement() {
    const server = app.getHttpServer();
    const created = await request(server)
      .post('/documents/upload')
      .attach(
        'file',
        makePdf(
          'SLA-17 service credits apply after a critical outage.',
          'Termination for convenience requires 30 days of written notice.',
        ),
        'Agreement.pdf',
      )
      .expect(201);
    const { id } = created.body as Document;
    const response = await request(server)
      .get(`/documents/${id}/chunks`)
      .expect(200);
    return { id, chunks: response.body as DocumentChunk[] };
  }

  beforeEach(async () => {
    embedQuery.mockReset().mockResolvedValue(embedding);
    search.mockReset().mockResolvedValue([]);
    records.clear();
    upsert.mockReset().mockImplementation((chunks) => {
      for (const chunk of chunks) records.set(chunk.chunkId, chunk);
      return Promise.resolve();
    });
    searchKeywords
      .mockReset()
      .mockImplementation((query) =>
        Promise.resolve(searchStoredRecords(query, records.values())),
      );
    generate.mockReset();
    const module = await legacyTestModule(true)
      .overrideProvider(INDEXING_OPTIONS)
      .useValue(readIndexingOptions({}))
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue({
        embedQuery,
        embedDocuments: (texts: string[]) =>
          Promise.resolve(texts.map(() => embedding)),
      })
      .overrideProvider(VECTOR_REPOSITORY)
      .useValue({
        prepare: () => Promise.resolve(),
        upsert,
        search,
        searchKeywords,
      })
      .overrideProvider(LLM_PROVIDER)
      .useValue({ generate })
      .overrideProvider(RETRIEVAL_OPTIONS)
      .useValue({ topK: 5 })
      .overrideProvider(RANKING_OPTIONS)
      .useValue(
        readRankingOptions({
          RETRIEVAL_CANDIDATE_COUNT: '3',
        }),
      )
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('finds a contract identifier through the Pinecone keyword branch without embedding the query', async () => {
    const { id, chunks } = await uploadAgreement();
    const server = app.getHttpServer();
    await request(server)
      .post('/documents')
      .send({ title: 'Other agreement', content: 'SLA-17 applies here too.' })
      .expect(201);
    const found = await request(server)
      .post('/retrieval/search')
      .send({
        query: 'sla-17',
        strategy: 'keyword',
        documentId: id.toUpperCase(),
        topK: 1,
      })
      .expect(200);
    const { results } = found.body as { results: VectorMatch[] };
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      documentId: id,
      chunkId: chunks[0].chunkId,
      pageNumber: 1,
    });
    expect(results[0].score).toBeGreaterThan(0);
    expect(embedQuery).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
    expect(searchKeywords).toHaveBeenCalledWith(
      { query: 'sla-17', documentId: id, topK: 1 },
      OFFLINE_OWNER,
    );
  });

  it('preserves explicit semantic search and accepts persistent-only evidence', async () => {
    const hit = remote(
      'Termination for convenience requires written notice.',
      0.89,
    );
    search.mockResolvedValueOnce([hit]);
    const server = app.getHttpServer();
    const query = 'How can either party exit early?';
    await request(server)
      .post('/retrieval/search')
      .send({ query, strategy: 'semantic', topK: 1 })
      .expect(200, { results: [hit] });
    expect(search.mock.calls[0][0].topK).toBe(1);
    await request(server)
      .post('/retrieval/search')
      .send({ query, strategy: 'keyword' })
      .expect(200, { results: [] });
  });

  it('defaults to hybrid RRF, keeping keyword-only and semantic-only chunks without duplicates', async () => {
    const { id, chunks } = await uploadAgreement();
    const local = chunks[0];
    const persistent = remote(
      'A critical outage entitles customers to a service credit.',
      0.9,
    );
    const remoteCopy: VectorMatch = {
      ...persistent,
      documentId: id,
      chunkId: local.chunkId,
      text: local.text,
      score: 0.8,
    };
    search.mockResolvedValueOnce([persistent, remoteCopy]);
    const found = await request(app.getHttpServer())
      .post('/retrieval/search')
      .send({
        query:
          'What service credits are available under SLA-17 after termination?',
        topK: 3,
      })
      .expect(200);
    const { results } = found.body as { results: VectorMatch[] };
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      chunkId: local.chunkId,
      documentTitle: 'Agreement',
      pageNumber: 1,
    });
    expect(results[0].score).toBeCloseTo(1 / 61 + 1 / 62);
    expect(new Set(results.map(({ chunkId }) => chunkId))).toEqual(
      new Set([local.chunkId, chunks[1].chunkId, persistent.chunkId]),
    );
    expect(search.mock.calls[0][0].topK).toBe(3);
    expect(searchKeywords).toHaveBeenCalledWith(
      {
        query:
          'What service credits are available under SLA-17 after termination?',
        topK: 3,
        documentId: undefined,
      },
      OFFLINE_OWNER,
    );
  });

  it('starts both branches together and applies the cosine threshold only to semantic hits', async () => {
    const hit = remote('Written notice under SLA-17.', 0.2);
    let allowKeyword!: () => void;
    const semanticStarted = new Promise<void>((resolve) => {
      allowKeyword = resolve;
    });
    const lexical = jest
      .spyOn(app.get(KeywordSearchService), 'search')
      .mockImplementationOnce(async () => {
        await semanticStarted;
        return [hit];
      });
    search.mockImplementationOnce(() => {
      allowKeyword();
      return Promise.resolve([hit]);
    });
    const response = await request(app.getHttpServer())
      .post('/retrieval/search')
      .send({
        query: 'sla-17',
        strategy: 'hybrid',
        documentId: hit.documentId,
        topK: 1,
        minScore: 0.5,
      })
      .expect(200);
    const { results } = response.body as { results: VectorMatch[] };
    expect(results[0].score).toBeCloseTo(1 / 61);
    expect(lexical).toHaveBeenCalledWith(
      'sla-17',
      3,
      hit.documentId,
      OFFLINE_OWNER,
    );
    expect(search.mock.calls[0][0]).toMatchObject({
      topK: 3,
      documentId: hit.documentId,
    });
  });

  it('uses a healthy hybrid branch when available and surfaces errors when no evidence remains', async () => {
    await uploadAgreement();
    search.mockRejectedValue(new Error('Persistent index unavailable'));
    const server = app.getHttpServer();
    const found = await request(server)
      .post('/retrieval/search')
      .send({ query: 'sla-17', strategy: 'hybrid', topK: 1 })
      .expect(200);
    expect((found.body as { results: VectorMatch[] }).results).toHaveLength(1);
    await request(server)
      .post('/retrieval/search')
      .send({ query: 'unmatched', strategy: 'hybrid', topK: 1 })
      .expect(502);
  });

  it('keeps the RRF ranking without a second lexical scoring pass', async () => {
    const first = remote('A notice period applies.', 0.9);
    const second = remote('Written notice is required.', 0.8);
    const third = remote('Written notice is delivered by mail.', 0.7);
    search.mockResolvedValue([first, second, third]);
    const res = await request(app.getHttpServer())
      .post('/retrieval/search')
      .send({ query: 'written notice', strategy: 'hybrid', topK: 3 })
      .expect(200);
    const { results } = res.body as { results: VectorMatch[] };
    expect(results.map(({ chunkId }) => chunkId)).toEqual([
      first.chunkId,
      second.chunkId,
      third.chunkId,
    ]);
    expect(results.map(({ score }) => score)).toEqual([1 / 61, 1 / 62, 1 / 63]);
  });

  it('documents hybrid as the default and omits reranking in both Swagger schemas', () => {
    const schema = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().build(),
    );
    for (const name of ['SearchDto', 'AskDto']) {
      const dto = schema.components?.schemas?.[name];
      expect(dto).toMatchObject({
        properties: {
          strategy: {
            default: 'hybrid',
            enum: ['semantic', 'keyword', 'hybrid'],
          },
        },
      });
      expect(dto).not.toHaveProperty('properties.rerank');
    }
  });

  it('passes retrieval choices through RAG while preserving citation metadata', async () => {
    const { id, chunks } = await uploadAgreement();
    const { text, chunkId } = chunks[0];
    generate.mockResolvedValueOnce({
      output: {
        status: 'answered',
        answer: text,
        citations: [{ sourceId: 'S1', excerpt: text }],
      },
    });
    await request(app.getHttpServer())
      .post('/rag/ask')
      .send({
        question: 'SLA-17 service credits?',
        strategy: 'keyword',
        documentId: id,
      })
      .expect(200, {
        status: 'answered',
        answer: text,
        citations: [
          {
            documentId: id,
            documentTitle: 'Agreement',
            pageNumber: 1,
            chunkId,
            excerpt: text,
          },
        ],
      });
    expect(embedQuery).not.toHaveBeenCalled();
  });

  it.each([
    { strategy: 'lexical' },
    { rerank: true },
    { rerank: false },
    { rerank: 'true' },
    { strategy: null },
  ])(
    'rejects invalid strategies and removed fields on both APIs',
    async (invalid) => {
      const server = app.getHttpServer();
      await request(server)
        .post('/retrieval/search')
        .send({ query: 'credits', ...invalid })
        .expect(400);
      await request(server)
        .post('/rag/ask')
        .send({ question: 'credits', ...invalid })
        .expect(400);
      expect(embedQuery).not.toHaveBeenCalled();
      expect(searchKeywords).not.toHaveBeenCalled();
      expect(generate).not.toHaveBeenCalled();
    },
  );
});
