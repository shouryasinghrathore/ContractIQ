import { readRankingOptions } from './ranking-config';

describe('ranking configuration', () => {
  it('defaults to a 20-candidate RRF with reranking disabled', () => {
    expect(readRankingOptions({})).toEqual({
      candidateCount: 20,
      rrfConstant: 60,
      rerankEnabled: false,
      rerankMaxCandidates: 10,
    });
  });

  it('loads candidate, RRF and reranking overrides', () => {
    expect(
      readRankingOptions({
        RETRIEVAL_CANDIDATE_COUNT: '15',
        RETRIEVAL_RRF_CONSTANT: '7',
        RETRIEVAL_RERANK_ENABLED: 'true',
        RETRIEVAL_RERANK_MAX_CANDIDATES: '3',
      }),
    ).toEqual({
      candidateCount: 15,
      rrfConstant: 7,
      rerankEnabled: true,
      rerankMaxCandidates: 3,
    });
  });

  it.each([
    ['RETRIEVAL_CANDIDATE_COUNT', '51'],
    ['RETRIEVAL_RRF_CONSTANT', '0'],
    ['RETRIEVAL_RERANK_ENABLED', 'yes'],
    ['RETRIEVAL_RERANK_MAX_CANDIDATES', '2.5'],
  ])('rejects an invalid %s', (key, value) => {
    expect(() => readRankingOptions({ [key]: value })).toThrow(key);
  });
});
