import { ApiError, type Models } from '@google/genai';
import {
  EmbeddingRateLimitError,
  InvalidEmbeddingError,
} from './embedding.provider';
import { GeminiEmbeddingProvider } from './gemini-embedding.provider';
import { readIndexingOptions } from './indexing-config';

describe('GeminiEmbeddingProvider', () => {
  const options = readIndexingOptions({ EMBEDDING_DIMENSIONS: '128' });
  const first = [3, 4, ...Array<number>(126).fill(0)];
  const second = [0, 2, ...Array<number>(126).fill(0)];
  const embedContent = jest.fn<
    ReturnType<Models['embedContent']>,
    Parameters<Models['embedContent']>
  >();

  beforeEach(() => embedContent.mockReset());
  afterEach(() => jest.restoreAllMocks());

  it('requests one ordered embedding per chunk and normalizes shortened Embedding 001 vectors', async () => {
    embedContent.mockResolvedValue({
      embeddings: [{ values: first }, { values: second }],
    });
    const provider = new GeminiEmbeddingProvider({ embedContent }, options);
    const vectors = await provider.embedDocuments(
      ['Payment terms', 'Confidentiality'],
      'Agreement',
    );
    expect(embedContent.mock.calls).toEqual([
      [
        {
          model: 'gemini-embedding-001',
          contents: [
            { role: 'user', parts: [{ text: 'Payment terms' }] },
            { role: 'user', parts: [{ text: 'Confidentiality' }] },
          ],
          config: {
            outputDimensionality: 128,
            taskType: 'RETRIEVAL_DOCUMENT',
            title: 'Agreement',
          },
        },
      ],
    ]);
    expect(vectors.map((vector) => vector.slice(0, 2))).toEqual([
      [0.6, 0.8],
      [0, 1],
    ]);
  });

  it('formats the input for Embedding 2 without a task type', async () => {
    embedContent.mockResolvedValue({ embeddings: [{ values: second }] });
    const provider = new GeminiEmbeddingProvider(
      { embedContent },
      { ...options, model: 'gemini-embedding-2' },
    );
    await provider.embedDocuments(['Net 30'], 'Agreement');
    expect(embedContent.mock.calls).toEqual([
      [
        {
          model: 'gemini-embedding-2',
          contents: [
            {
              role: 'user',
              parts: [{ text: 'title: Agreement | text: Net 30' }],
            },
          ],
          config: { outputDimensionality: 128 },
        },
      ],
    ]);
  });

  it.each([
    ['missing embeddings', {}],
    ['wrong count', { embeddings: [] }],
    ['wrong dimension', { embeddings: [{ values: [1] }] }],
    [
      'non-finite values',
      { embeddings: [{ values: [Infinity, ...first.slice(1)] }] },
    ],
    ['zero vector', { embeddings: [{ values: first.map(() => 0) }] }],
  ])('rejects %s', async (_label, response) => {
    embedContent.mockResolvedValue(response);
    const provider = new GeminiEmbeddingProvider({ embedContent }, options);
    await expect(
      provider.embedDocuments(['Net 30'], 'Agreement'),
    ).rejects.toThrow(InvalidEmbeddingError);
  });

  it('skips empty requests', async () => {
    const provider = new GeminiEmbeddingProvider({ embedContent }, options);
    await expect(provider.embedDocuments([], 'Agreement')).resolves.toEqual([]);
    expect(embedContent).not.toHaveBeenCalled();
  });

  it.each([
    [
      'gemini-embedding-001',
      'When is payment due?',
      { taskType: 'RETRIEVAL_QUERY' },
    ],
    [
      'gemini-embedding-2',
      'task: search result | query: When is payment due?',
      {},
    ],
  ] as const)(
    'uses the matching query configuration for %s',
    async (model, text, config) => {
      embedContent.mockResolvedValue({ embeddings: [{ values: first }] });
      const provider = new GeminiEmbeddingProvider(
        { embedContent },
        { ...options, model },
      );

      const vector = await provider.embedQuery('When is payment due?');

      expect(vector).toHaveLength(128);
      expect(vector.slice(0, 2)).toEqual(
        model === 'gemini-embedding-001' ? [0.6, 0.8] : [3, 4],
      );
      expect(embedContent.mock.calls).toEqual([
        [
          {
            model,
            contents: [{ role: 'user', parts: [{ text }] }],
            config: { outputDimensionality: 128, ...config },
          },
        ],
      ]);
    },
  );

  it('lets the SDK retry a throttled batch and carries a request timeout signal', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() =>
        Promise.resolve(
          Response.json(
            { error: { code: 429, message: 'Rate limit' } },
            { status: 429 },
          ),
        ),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(
          Response.json({
            embeddings: [{ values: first }, { values: second }],
          }),
        ),
      );

    const provider = GeminiEmbeddingProvider.connect('fake-key', options);
    await expect(
      provider.embedDocuments(['A', 'B'], 'Agreement'),
    ).resolves.toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [firstRequest, nextRequest] = fetchMock.mock.calls;
    expect(new Request(firstRequest[0], firstRequest[1]).url).toMatch(
      /:batchEmbedContents$/,
    );
    expect(firstRequest[1]?.signal).toBeDefined();
    expect(nextRequest[1]?.signal).not.toBe(firstRequest[1]?.signal);
  });

  it('reports a rate limit after the SDK exhausts retries', async () => {
    embedContent.mockRejectedValue(
      new ApiError({ status: 429, message: 'Rate limit' }),
    );
    const provider = new GeminiEmbeddingProvider({ embedContent }, options);
    await expect(provider.embedDocuments(['A'], 'Agreement')).rejects.toThrow(
      EmbeddingRateLimitError,
    );
  });
});
