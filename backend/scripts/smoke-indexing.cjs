const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { NestFactory } = require('@nestjs/core');
const { JwtService } = require('@nestjs/jwt');
const { AppModule } = require('../dist/app.module');
const { DocumentsService } = require('../dist/documents/documents.service');
const { AuthService } = require('../dist/auth/auth.service');
const { MONGO_DB } = require('../dist/storage/mongo.module');
const {
  readIndexingOptions,
  requiredEnv,
} = require('../dist/indexing/indexing-config');
const {
  createPineconeClient,
} = require('../dist/indexing/pinecone-vector.repository');

async function smokeTest() {
  const checkRag = process.argv.includes('--rag');
  const checkRetrieval = checkRag || process.argv.includes('--retrieval');
  const settings = readIndexingOptions(process.env);
  const name = requiredEnv(process.env, 'PINECONE_INDEX');
  const key = requiredEnv(process.env, 'PINECONE_API_KEY');
  requiredEnv(process.env, 'GEMINI_API_KEY');
  requiredEnv(process.env, 'MONGODB_URI');
  requiredEnv(process.env, 'JWT_SECRET');
  if (checkRag) requiredEnv(process.env, 'GROQ_API_KEY');

  const createApp = checkRetrieval
    ? () =>
        NestFactory.create(AppModule, { logger: false, abortOnError: false })
    : () =>
        NestFactory.createApplicationContext(AppModule, {
          logger: false,
          abortOnError: false,
        });
  const app = await createApp();
  const documents = app.get(DocumentsService);
  let ownerId;
  let document;
  try {
    const { accessToken } = await app.get(AuthService).register({
      email: `smoke-${randomUUID()}@contractiq.test`,
      password: randomUUID(),
    });
    ({ sub: ownerId } = await app.get(JwtService).verifyAsync(accessToken));
    const authorization = `Bearer ${accessToken}`;
    document = await documents.create(
      {
        title: 'ContractIQ smoke test',
        content: 'This synthetic clause requires payment within 30 days.',
      },
      ownerId,
    );
    const status = await documents.getIndexingStatus(document.id, ownerId);
    if (status.status !== 'indexed') {
      throw new Error(
        `Indexing status is ${status.status} (${status.error ?? 'no error code'})`,
      );
    }
    const [chunk] = await documents.findChunksByDocumentId(
      document.id,
      ownerId,
    );
    assert.ok(chunk);

    const client = createPineconeClient(key);
    const { host } = await client.describeIndex(name);
    const index = client.index(name, host).namespace(`user-${ownerId}`);
    // Pinecone may take a few seconds to expose an acknowledged write to reads.
    let record;
    for (let attempt = 0; attempt < 12 && !record; attempt++) {
      const fetched = await index.documents.fetch({ ids: [chunk.chunkId] });
      record = fetched.documents[chunk.chunkId];
      if (!record) await delay(2_500);
    }
    assert.ok(
      record,
      'Pinecone did not expose the record within the smoke-test window',
    );
    assert.equal(record.embedding.length, settings.dimensions);
    assert.equal(record.documentId, document.id);
    assert.equal(record.text, chunk.text);
    console.log(
      `Verified indexed chunk ${chunk.chunkId} with ${settings.dimensions} dimensions.`,
    );
    if (checkRetrieval) {
      await app.listen(0, '127.0.0.1');
      const baseUrl = await app.getUrl();
      for (const strategy of ['keyword', 'semantic', 'hybrid']) {
        await verifyRetrieval(
          baseUrl,
          document,
          chunk,
          authorization,
          strategy,
        );
      }
      if (checkRag) await verifyRag(baseUrl, document, chunk, authorization);
    }
  } finally {
    try {
      if (ownerId) {
        const owned = await documents.findAll(ownerId);
        for (const { id } of owned) await documents.delete(id, ownerId);
        await app.get(MONGO_DB).collection('users').deleteOne({ _id: ownerId });
      }
    } finally {
      await app.close();
    }
  }
}

async function verifyRetrieval(
  baseUrl,
  document,
  chunk,
  authorization,
  strategy,
) {
  let match;
  for (let attempt = 0; attempt < 5 && !match; attempt++) {
    const response = await fetch(`${baseUrl}/retrieval/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: authorization,
      },
      body: JSON.stringify({
        query: 'What is the deadline for payment?',
        strategy,
        documentId: document.id,
        topK: 1,
        minScore: -1,
      }),
    });
    assert.equal(response.status, 200);
    const { results } = await response.json();
    match = results[0];
    if (!match && attempt < 4) await delay(2_500);
  }
  assert.ok(match, 'The synthetic clause did not become visible to search');
  assert.equal(match.chunkId, chunk.chunkId);
  assert.equal(match.text, chunk.text);
  assert.equal(match.documentId, document.id);
  assert.ok(Number.isFinite(match.score));
  console.log(`Verified ${strategy} retrieval for chunk ${match.chunkId}.`);
}

async function verifyRag(baseUrl, document, chunk, authorization) {
  const response = await fetch(`${baseUrl}/rag/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authorization,
    },
    body: JSON.stringify({
      question: 'What is the deadline for payment?',
      strategy: 'keyword',
      documentId: document.id,
      topK: 1,
    }),
  });
  assert.equal(response.status, 200);
  const { status, answer, citations } = await response.json();
  assert.equal(status, 'answered');
  assert.match(answer, /\b(?:30|thirty)\b/i);
  assert.ok(citations.length > 0);
  for (const citation of citations) {
    assert.equal(citation.chunkId, chunk.chunkId);
    assert.equal(citation.documentId, document.id);
    assert.ok(chunk.text.includes(citation.excerpt));
  }
  console.log(
    'Verified a grounded answer using Pinecone keyword results and verified citations.',
  );
}

smokeTest().catch((error) => {
  const message = error instanceof Error ? error.message : '';
  if (
    /^(?:[A-Z_]+ is required|Indexing status is (?:pending|failed) \([a-z_ ]+\))$/.test(
      message,
    )
  ) {
    console.error(message);
  } else {
    console.error(
      'Smoke test failed. Verify the configured model, credentials and index.',
    );
  }
  process.exitCode = 1;
});
