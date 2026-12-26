import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MongoClient } from 'mongodb';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { accessTokens } from '../src/auth/auth.module';
import {
  USER_REPOSITORY,
  type StoredUser,
  type UserRepository,
} from '../src/auth/user.repository';
import type { Document } from '../src/documents/document';
import { DOCUMENT_REPOSITORY } from '../src/documents/document.repository';
import { InMemoryDocumentRepository } from '../src/documents/in-memory-document.repository';
import { EMBEDDING_PROVIDER } from '../src/indexing/embedding.provider';
import {
  INDEXING_OPTIONS,
  readIndexingOptions,
} from '../src/indexing/indexing-config';
import {
  VECTOR_REPOSITORY,
  type VectorRecord,
  type VectorRepository,
} from '../src/indexing/vector.repository';
import { LLM_PROVIDER } from '../src/rag/llm.provider';
import { MONGO_CLIENT } from '../src/storage/mongo.module';
import { searchStoredRecords } from './fixtures/pinecone-search';

const mongoUri = process.env.TEST_MONGODB_URI;
const secret = 'integration-test-jwt-secret-at-least-32-bytes';
const password = 'synthetic passphrase';

describe(`Authentication and isolation (${mongoUri ? 'real MongoDB' : 'in-memory fixture'})`, () => {
  let app: INestApplication<App>;
  let databaseName: string;
  let env: { restore(): void };
  let byOwner: Map<string, Map<string, VectorRecord>>;
  let users: UserRepository;
  let local: InMemoryDocumentRepository;
  const vector = Array<number>(768).fill(0.5);
  const embedDocuments = jest.fn((texts: string[]) =>
    Promise.resolve(texts.map(() => vector)),
  );
  const generate = jest.fn();
  const upsert = jest.fn<
    ReturnType<VectorRepository['upsert']>,
    Parameters<VectorRepository['upsert']>
  >();
  const search = jest.fn<
    ReturnType<VectorRepository['search']>,
    Parameters<VectorRepository['search']>
  >();
  const deleteVectors = jest.fn<
    ReturnType<VectorRepository['delete']>,
    Parameters<VectorRepository['delete']>
  >();

  async function open() {
    const module = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(INDEXING_OPTIONS)
      .useValue(readIndexingOptions({ EMBEDDING_BATCH_SIZE: '1' }))
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue({ embedDocuments, embedQuery: () => Promise.resolve(vector) })
      .overrideProvider(VECTOR_REPOSITORY)
      .useValue({
        prepare: () => Promise.resolve(),
        upsert,
        search,
        searchKeywords: (
          ...[query, owner]: Parameters<VectorRepository['searchKeywords']>
        ) =>
          Promise.resolve(
            searchStoredRecords(query, byOwner.get(owner)?.values() ?? []),
          ),
        delete: deleteVectors,
      })
      .overrideProvider(LLM_PROVIDER)
      .useValue({ generate });
    if (!mongoUri) {
      module
        .overrideProvider(MONGO_CLIENT)
        .useValue({ db: () => ({}), close: () => Promise.resolve() })
        .overrideProvider(DOCUMENT_REPOSITORY)
        .useValue(local)
        .overrideProvider(USER_REPOSITORY)
        .useValue(users);
    }
    app = (await module.compile()).createNestApplication();
    await app.init();
  }

  beforeEach(async () => {
    databaseName = `contractiq_test_${randomUUID().replaceAll('-', '')}`;
    env = jest.replaceProperty(process, 'env', {
      ...process.env,
      MONGODB_URI: mongoUri,
      MONGODB_DATABASE: databaseName,
      JWT_SECRET: secret,
      JWT_TTL_SECONDS: '900',
      PINECONE_INDEX: 'contractiq-test',
      DOCUMENT_CHUNK_SIZE: '250',
      DOCUMENT_CHUNK_OVERLAP: '20',
      AUTH_RATE_LIMIT_MAX: '5',
    });
    local = new InMemoryDocumentRepository();
    const records = new Map<string, StoredUser>();
    users = {
      create: (user) => {
        if (records.has(user.email)) return Promise.resolve(false);
        records.set(user.email, user);
        return Promise.resolve(true);
      },
      findByEmail: (email) => Promise.resolve(records.get(email) ?? null),
    };
    byOwner = new Map();
    embedDocuments.mockClear();
    generate.mockReset();
    upsert.mockReset().mockImplementation((records, owner) => {
      const namespace = byOwner.get(owner) ?? new Map<string, VectorRecord>();
      for (const record of records) namespace.set(record.chunkId, record);
      byOwner.set(owner, namespace);
      return Promise.resolve();
    });
    search.mockReset().mockImplementation((query, owner) =>
      Promise.resolve(
        [...(byOwner.get(owner)?.values() ?? [])]
          .filter(
            (record) =>
              !query.documentId || query.documentId === record.documentId,
          )
          .slice(0, query.topK)
          .map((record) => ({
            chunkId: record.chunkId,
            documentId: record.documentId,
            documentTitle: record.documentTitle,
            chunkIndex: record.chunkIndex,
            text: record.text,
            pageNumber: record.pageNumber,
            score: 0.9,
          })),
      ),
    );
    deleteVectors.mockReset().mockImplementation((ids, owner) => {
      for (const id of ids) byOwner.get(owner)?.delete(id);
      return Promise.resolve();
    });
    await open();
  });

  afterEach(async () => {
    await app?.close();
    if (mongoUri) {
      const client = new MongoClient(mongoUri);
      try {
        await client.db(databaseName).dropDatabase();
      } finally {
        await client.close();
      }
    }
    env.restore();
  });

  async function register(email: string) {
    const response = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password })
      .expect(201);
    const { accessToken } = response.body as { accessToken: string };
    const { sub } = await accessTokens(secret, 900).verifyAsync<{
      sub: string;
    }>(accessToken);
    return { authorization: `Bearer ${accessToken}`, id: sub };
  }

  async function upload(authorization: string, content: string) {
    const response = await request(app.getHttpServer())
      .post('/documents')
      .set('Authorization', authorization)
      .send({ title: 'Synthetic agreement', content })
      .expect(201);
    return response.body as Document;
  }

  it('registers and logs in, rejects duplicate registration, and rejects forged or expired JWTs', async () => {
    const server = app.getHttpServer();
    await request(server)
      .post('/retrieval/search')
      .send({ query: 'payment' })
      .expect(401);
    await request(server)
      .post('/rag/ask')
      .send({ question: 'payment' })
      .expect(401);
    const user = await register('OWNER@example.test');
    await request(server)
      .get('/documents')
      .set('Authorization', user.authorization)
      .expect(200, []);
    await request(server)
      .post('/auth/register')
      .send({ email: 'owner@example.test', password })
      .expect(409);
    await request(server)
      .post('/auth/login')
      .send({ email: 'owner@example.test', password: 'wrong password' })
      .expect(401);
    await request(server)
      .post('/auth/login')
      .send({ email: 'owner@example.test', password })
      .expect(200);
    for (const jwt of [
      accessTokens('different-test-secret-that-is-long-enough', 900),
      accessTokens(secret, -1),
    ]) {
      await request(server)
        .get('/documents')
        .set('Authorization', `Bearer ${await jwt.signAsync({ sub: user.id })}`)
        .expect(401);
    }
    await request(server)
      .post('/documents')
      .set('Authorization', user.authorization)
      .send({ title: 'Denied', content: 'Synthetic', ownerId: randomUUID() })
      .expect(400);
  });

  it('enforces ownership for documents, chunks, retries, deletion, retrieval and RAG', async () => {
    const alice = await register('alice@example.test');
    const bob = await register('bob@example.test');
    const a = await upload(alice.authorization, 'Alice ALPHA-7 payment terms.');
    const b = await upload(
      bob.authorization,
      'Bob BETA-8 confidential payment terms.',
    );
    const server = app.getHttpServer();
    const root = `/documents/${b.id}`;
    const listed = await request(server)
      .get('/documents')
      .set('Authorization', alice.authorization)
      .expect(200);
    expect(listed.body).toEqual([
      { id: a.id, title: a.title, createdAt: a.createdAt },
    ]);
    for (const path of [root, `${root}/chunks`, `${root}/indexing`]) {
      await request(server)
        .get(path)
        .set('Authorization', alice.authorization)
        .expect(404);
    }
    await request(server)
      .post(`${root}/indexing/retry`)
      .set('Authorization', alice.authorization)
      .expect(404);
    await request(server)
      .delete(root)
      .set('Authorization', alice.authorization)
      .expect(404);
    for (const strategy of ['semantic', 'keyword', 'hybrid']) {
      await request(server)
        .post('/retrieval/search')
        .set('Authorization', alice.authorization)
        .send({ query: 'payment', documentId: b.id, strategy })
        .expect(404);
      await request(server)
        .post('/rag/ask')
        .set('Authorization', alice.authorization)
        .send({ question: 'payment', documentId: b.id, strategy })
        .expect(404);
    }
    expect(search).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    await request(server)
      .post('/retrieval/search')
      .set('Authorization', alice.authorization)
      .send({ query: 'BETA-8', strategy: 'keyword' })
      .expect(200, { results: [] });
    const bobVector = [...byOwner.get(bob.id)!.values()][0];
    const foreignMatches = [
      { ...bobVector, score: 0.98 },
      { ...bobVector, documentId: a.id, score: 0.97 },
    ];
    search.mockResolvedValueOnce(foreignMatches);
    await request(server)
      .post('/retrieval/search')
      .set('Authorization', alice.authorization)
      .send({ query: 'payment', strategy: 'semantic' })
      .expect(200, { results: [] });
    search.mockResolvedValueOnce(foreignMatches);
    const hybrid = await request(server)
      .post('/retrieval/search')
      .set('Authorization', alice.authorization)
      .send({ query: 'payment' })
      .expect(200);
    // Default hybrid still returns the owned keyword hit and drops both forged semantic hits.
    expect(hybrid.body).toEqual({
      results: [
        expect.objectContaining({
          documentId: a.id,
          text: 'Alice ALPHA-7 payment terms.',
        }),
      ],
    });
    expect(hybrid.text).not.toContain('BETA-8');
    expect(search.mock.calls[0][1]).toBe(alice.id);
    expect(search.mock.calls[1][1]).toBe(alice.id);
    expect(upsert.mock.calls.map(([, owner]) => owner)).toEqual([
      alice.id,
      bob.id,
    ]);
  });

  it('hides a failed deletion and safely retries it without touching other documents', async () => {
    const user = await register('delete@example.test');
    const doc = await upload(user.authorization, 'Delete DEL-7 payment terms.');
    const survivor = await upload(user.authorization, 'Keep DEL-8 term.');
    const server = app.getHttpServer();
    const root = `/documents/${doc.id}`;
    await request(server)
      .post('/retrieval/search')
      .set('Authorization', user.authorization)
      .send({ query: 'DEL-7', strategy: 'keyword' })
      .expect(200);
    deleteVectors.mockRejectedValueOnce(new Error('Synthetic vector outage'));
    await request(server)
      .delete(root)
      .set('Authorization', user.authorization)
      .expect(503);
    await request(server)
      .get(root)
      .set('Authorization', user.authorization)
      .expect(404);
    await request(server)
      .post('/retrieval/search')
      .set('Authorization', user.authorization)
      .send({ query: 'DEL-7', strategy: 'keyword' })
      .expect(200, { results: [] });
    const semantic = await request(server)
      .post('/retrieval/search')
      .set('Authorization', user.authorization)
      .send({ query: 'payment' })
      .expect(200);
    expect(semantic.text).not.toContain(doc.id);
    await request(server)
      .delete(root)
      .set('Authorization', user.authorization)
      .expect(204);
    expect(deleteVectors.mock.calls[1]).toEqual(deleteVectors.mock.calls[0]);
    expect(
      [...byOwner.get(user.id)!.values()].map(({ documentId }) => documentId),
    ).toEqual([survivor.id]);
  });

  it('rate limits repeated login attempts', async () => {
    const server = app.getHttpServer();
    for (let attempt = 0; attempt < 5; attempt++) {
      await request(server)
        .post('/auth/login')
        .send({ email: 'unknown@example.test', password })
        .expect(401);
    }
    await request(server)
      .post('/auth/login')
      .send({ email: 'unknown@example.test', password })
      .expect(429);
  });

  (mongoUri ? it : it.skip)(
    'reopens persisted accounts and documents, retains Pinecone search and replays the saved embedding checkpoint',
    async () => {
      const user = await register('restart@example.test');
      const write = upsert.getMockImplementation()!;
      upsert
        .mockImplementationOnce(write)
        .mockImplementationOnce(async (records, owner) => {
          await write(records, owner);
          throw new Error('Response lost after remote commit');
        });
      const doc = await upload(
        user.authorization,
        `Recovery RE-17 ${'payment '.repeat(36)}`,
      );
      const status = `/documents/${doc.id}/indexing`;
      const failed = await request(app.getHttpServer())
        .get(status)
        .set('Authorization', user.authorization)
        .expect(200);
      expect(failed.body).toMatchObject({
        status: 'failed',
        indexedChunks: 1,
        totalChunks: 2,
      });
      await app.close();
      await open();
      const server = app.getHttpServer();
      await request(server)
        .post('/auth/login')
        .send({ email: 'restart@example.test', password })
        .expect(200);
      const keyword = await request(server)
        .post('/retrieval/search')
        .set('Authorization', user.authorization)
        .send({ query: 'RE-17', strategy: 'keyword' })
        .expect(200);
      expect(keyword.text).toContain(doc.id);
      await request(server)
        .get(status)
        .set('Authorization', user.authorization)
        .expect(200, failed.body);
      const retried = await request(server)
        .post(`${status}/retry`)
        .set('Authorization', user.authorization)
        .expect(200);
      expect(retried.body).toMatchObject({
        status: 'indexed',
        indexedChunks: 2,
        totalChunks: 2,
      });
      expect(embedDocuments).toHaveBeenCalledTimes(2);
      expect(upsert.mock.calls[1]).toEqual(upsert.mock.calls[2]);
      expect(byOwner.get(user.id)?.size).toBe(2);
    },
  );
});
