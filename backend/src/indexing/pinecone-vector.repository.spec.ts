import { OFFLINE_OWNER } from '../documents/in-memory-document.repository';
import {
  createPineconeClient,
  PineconeVectorRepository,
} from './pinecone-vector.repository';
import { readIndexingOptions } from './indexing-config';
import {
  VectorIndexMismatchError,
  VectorRateLimitError,
} from './vector.repository';

describe('PineconeVectorRepository', () => {
  const options = readIndexingOptions({});
  const indexName = 'contractiq-gemini-001-768';
  const host = 'example.svc.pinecone.io';
  const documentsUrl = `https://${host}/namespaces/user-${OFFLINE_OWNER}/documents`;
  const description = {
    name: indexName,
    host,
    deletion_protection: 'disabled',
    deployment: {
      deployment_type: 'managed',
      cloud: 'aws',
      region: 'us-east-1',
    },
    status: { ready: true, state: 'Ready' },
    tags: {
      contractiq_embedding_model: options.model,
      contractiq_input_version: '1',
    },
    schema: {
      fields: {
        text: { type: 'string', full_text_search: {} },
        embedding: { type: 'dense_vector', dimension: 768, metric: 'cosine' },
      },
    },
  };
  const record = {
    chunkId: 'chunk-1',
    embedding: Array<number>(768).fill(0.25),
    text: 'Original clause',
    documentId: 'document-1',
    documentTitle: 'Agreement',
    chunkIndex: 0,
  };

  afterEach(() => jest.restoreAllMocks());

  it('validates the schema and upserts both full text and dense values in the owner namespace', async () => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => Promise.resolve(Response.json(description)))
      .mockImplementationOnce(() =>
        Promise.resolve(Response.json({ upserted_count: 2 })),
      );
    const repository = new PineconeVectorRepository(
      createPineconeClient('fake-key'),
      indexName,
      options,
    );
    await repository.prepare();
    await repository.upsert(
      [record, { ...record, chunkId: 'chunk-2', pageNumber: 3, chunkIndex: 1 }],
      OFFLINE_OWNER,
    );

    expect(transport).toHaveBeenCalledTimes(2);
    const [describe, upsert] = transport.mock.calls;
    const describeRequest = new Request(describe[0], describe[1]);
    expect(describeRequest.url).toBe(
      `https://api.pinecone.io/indexes/${indexName}`,
    );
    const upsertRequest = new Request(upsert[0], upsert[1]);
    expect(upsertRequest.url).toBe(documentsUrl + '/upsert');
    const body: unknown = await upsertRequest.json();
    const metadata = {
      text: 'Original clause',
      documentId: 'document-1',
      documentTitle: 'Agreement',
      chunkIndex: 0,
    };
    expect(body).toMatchObject({
      documents: [
        { _id: 'chunk-1', embedding: record.embedding, ...metadata },
        {
          ...metadata,
          _id: 'chunk-2',
          embedding: record.embedding,
          chunkIndex: 1,
          pageNumber: 3,
        },
      ],
    });
  });

  it.each([
    { schema: { fields: { embedding: description.schema.fields.embedding } } },
    {
      schema: {
        fields: {
          text: description.schema.fields.text,
          embedding: {
            type: 'dense_vector',
            dimension: 1536,
            metric: 'cosine',
          },
        },
      },
    },
    {
      schema: {
        fields: {
          text: description.schema.fields.text,
          embedding: {
            type: 'dense_vector',
            dimension: 768,
            metric: 'dotproduct',
          },
        },
      },
    },
    {
      tags: {
        contractiq_embedding_model: 'gemini-embedding-2',
        contractiq_input_version: '1',
      },
    },
    { tags: {} },
    {
      deployment: {
        deployment_type: 'managed',
        cloud: 'aws',
        region: 'us-west-2',
      },
    },
    { read_capacity: { mode: 'Dedicated' } },
  ])('rejects an incompatible index before writing', async (override) => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(Response.json({ ...description, ...override })),
      );
    const repository = new PineconeVectorRepository(
      createPineconeClient('fake-key'),
      indexName,
      options,
    );
    await expect(repository.upsert([record], OFFLINE_OWNER)).rejects.toThrow(
      VectorIndexMismatchError,
    );
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('reports a Pinecone rate limit as a retryable indexing failure', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => Promise.resolve(Response.json(description)))
      .mockImplementationOnce(() =>
        Promise.resolve(
          Response.json({ code: 8, message: 'Rate limit' }, { status: 429 }),
        ),
      );
    const repository = new PineconeVectorRepository(
      createPineconeClient('fake-key'),
      indexName,
      options,
    );
    await expect(repository.upsert([record], OFFLINE_OWNER)).rejects.toThrow(
      VectorRateLimitError,
    );
  });

  it('splits a large payload into multiple upserts without losing records', async () => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => Promise.resolve(Response.json(description)))
      .mockImplementation(async (input, init) => {
        const payload = (await new Request(input, init).json()) as {
          documents: unknown[];
        };
        return Response.json({ upserted_count: payload.documents.length });
      });
    const repository = new PineconeVectorRepository(
      createPineconeClient('fake-key'),
      indexName,
      options,
    );
    const records = Array.from({ length: 64 }, (_, index) => ({
      ...record,
      chunkId: `chunk-${index}`,
      text: 'x'.repeat(35_000),
    }));
    await repository.upsert(records, OFFLINE_OWNER);

    expect(transport).toHaveBeenCalledTimes(3);
    const ids: string[] = [];
    for (const [input, init] of transport.mock.calls.slice(1)) {
      const body = await new Request(input, init).text();
      expect(Buffer.byteLength(body)).toBeLessThan(2_000_000);
      const payload = JSON.parse(body) as { documents: { _id: string }[] };
      ids.push(...payload.documents.map(({ _id }) => _id));
    }
    expect(ids).toEqual(records.map(({ chunkId }) => chunkId));
  });

  it('queries the same index with topK and a metadata equality filter', async () => {
    const metadata = {
      documentId: 'document-1',
      documentTitle: 'Agreement',
      chunkIndex: 1,
      pageNumber: 3,
      text: 'Payment is due within 30 days.',
    };
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(description))
      .mockResolvedValueOnce(
        Response.json({
          matches: [{ _id: 'chunk-1', _score: 0.82, ...metadata }],
          namespace: '',
        }),
      );
    const repository = new PineconeVectorRepository(
      createPineconeClient('fake-key'),
      indexName,
      options,
    );

    await expect(
      repository.search(
        {
          embedding: record.embedding,
          topK: 1,
          documentId: 'document-1',
        },
        OFFLINE_OWNER,
      ),
    ).resolves.toEqual([{ chunkId: 'chunk-1', score: 0.82, ...metadata }]);

    const [input, init] = transport.mock.calls[1];
    const queryRequest = new Request(input, init);
    expect(queryRequest.url).toBe(documentsUrl + '/search');
    const body: unknown = await queryRequest.json();
    expect(body).toMatchObject({
      score_by: [
        { type: 'dense_vector', field: 'embedding', values: record.embedding },
      ],
      top_k: 1,
      include_fields: [
        'text',
        'documentId',
        'documentTitle',
        'chunkIndex',
        'pageNumber',
      ],
      filter: { documentId: { $eq: 'document-1' } },
    });
  });

  it('queries full text through Pinecone in the same owner namespace', async () => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(description))
      .mockResolvedValueOnce(
        Response.json({
          matches: [
            {
              _id: record.chunkId,
              _score: 4.2,
              text: record.text,
              documentId: record.documentId,
              documentTitle: record.documentTitle,
              chunkIndex: record.chunkIndex,
              pageNumber: 2,
            },
          ],
        }),
      );
    const repository = new PineconeVectorRepository(
      createPineconeClient('fake-key'),
      indexName,
      options,
    );
    await expect(
      repository.searchKeywords(
        { query: 'SLA-17', topK: 3, documentId: record.documentId },
        OFFLINE_OWNER,
      ),
    ).resolves.toMatchObject([
      { chunkId: record.chunkId, pageNumber: 2, score: 4.2 },
    ]);
    const [input, init] = transport.mock.calls[1];
    const request = new Request(input, init);
    expect(request.url).toBe(documentsUrl + '/search');
    expect(await request.json()).toMatchObject({
      score_by: [{ type: 'text', fields: ['text'], query: 'SLA-17' }],
      filter: { documentId: { $eq: record.documentId } },
      top_k: 3,
    });
  });

  it('deletes only the requested chunk IDs in the owner namespace', async () => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(description))
      .mockResolvedValueOnce(Response.json({}));
    const repository = new PineconeVectorRepository(
      createPineconeClient('fake-key'),
      indexName,
      options,
    );
    await repository.delete(['chunk-1', 'chunk-2'], OFFLINE_OWNER);
    const [input, init] = transport.mock.calls[1];
    const deletion = new Request(input, init);
    expect(deletion.url).toBe(documentsUrl + '/delete');
    expect(await deletion.json()).toEqual({
      ids: ['chunk-1', 'chunk-2'],
    });
  });

  it('treats an explicitly missing owner namespace as empty for search and deletion', async () => {
    const missing = () =>
      Response.json(
        {
          code: 5,
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
              reason: 'NAMESPACE_NOT_FOUND',
            },
          ],
        },
        { status: 404 },
      );
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(description))
      .mockImplementation(() => Promise.resolve(missing()));
    const repository = new PineconeVectorRepository(
      createPineconeClient('fake-key'),
      indexName,
      options,
    );
    await expect(
      repository.search(
        { embedding: record.embedding, topK: 1 },
        OFFLINE_OWNER,
      ),
    ).resolves.toEqual([]);
    await expect(
      repository.delete([record.chunkId], OFFLINE_OWNER),
    ).resolves.toBeUndefined();
  });

  it('rejects matches with missing source metadata', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(description))
      .mockResolvedValueOnce(
        Response.json({
          matches: [
            {
              _id: 'chunk-1',
              _score: 0.82,
              text: 'Missing source',
            },
          ],
          namespace: '',
        }),
      );
    const repository = new PineconeVectorRepository(
      createPineconeClient('fake-key'),
      indexName,
      options,
    );
    await expect(
      repository.search(
        { embedding: record.embedding, topK: 1 },
        OFFLINE_OWNER,
      ),
    ).rejects.toThrow('Pinecone returned invalid match metadata or score');
  });
});
