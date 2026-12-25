import { readRetrievalOptions } from './retrieval-config';

describe('retrieval configuration', () => {
  it('defaults to five candidates with no score threshold', () => {
    expect(readRetrievalOptions({ RETRIEVAL_MIN_SCORE: ' ' })).toEqual({
      topK: 5,
    });
  });

  it('accepts configured topK and a zero score threshold', () => {
    expect(
      readRetrievalOptions({ RETRIEVAL_TOP_K: '12', RETRIEVAL_MIN_SCORE: '0' }),
    ).toEqual({ topK: 12, minScore: 0 });
  });

  it.each([
    ['RETRIEVAL_TOP_K', '51'],
    ['RETRIEVAL_TOP_K', '2.5'],
    ['RETRIEVAL_MIN_SCORE', 'NaN'],
    ['RETRIEVAL_MIN_SCORE', '-1.1'],
  ])('rejects an invalid %s at startup', (name, value) => {
    expect(() => readRetrievalOptions({ [name]: value })).toThrow(name);
  });
});
