import { readIndexingOptions, requiredEnv } from './indexing-config';
import { pineconeIndexName } from './pinecone-vector.repository';

describe('indexing configuration', () => {
  it('uses defaults and validates overrides', () => {
    expect(readIndexingOptions({})).toEqual({
      model: 'gemini-embedding-001',
      dimensions: 768,
      batchSize: 16,
      timeoutMs: 10000,
    });
    expect(
      readIndexingOptions({
        EMBEDDING_MODEL: 'gemini-embedding-2',
        EMBEDDING_DIMENSIONS: '1536',
        EMBEDDING_BATCH_SIZE: '32',
        EMBEDDING_TIMEOUT_MS: '5000',
      }),
    ).toEqual({
      model: 'gemini-embedding-2',
      dimensions: 1536,
      batchSize: 32,
      timeoutMs: 5000,
    });
  });

  it.each([
    ['EMBEDDING_MODEL', 'retired-model'],
    ['EMBEDDING_DIMENSIONS', '3073'],
    ['EMBEDDING_BATCH_SIZE', '0'],
    ['EMBEDDING_TIMEOUT_MS', '1.5'],
  ])('rejects an invalid %s', (key, value) => {
    expect(() => readIndexingOptions({ [key]: value })).toThrow(key);
  });

  it('rejects missing credentials and invalid index names without echoing their values', () => {
    expect(() => requiredEnv({}, 'GEMINI_API_KEY')).toThrow(
      'GEMINI_API_KEY is required',
    );
    expect(() =>
      requiredEnv({ PINECONE_API_KEY: ' ' }, 'PINECONE_API_KEY'),
    ).toThrow('PINECONE_API_KEY is required');
    expect(() => pineconeIndexName('Invalid Name')).toThrow('PINECONE_INDEX');
  });
});
