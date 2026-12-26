import { readRankingOptions } from './ranking-config';

describe('ranking configuration', () => {
  it('defaults to a 20-candidate RRF', () => {
    expect(readRankingOptions({})).toEqual({
      candidateCount: 20,
      rrfConstant: 60,
    });
  });

  it('loads candidate and RRF overrides', () => {
    expect(
      readRankingOptions({
        RETRIEVAL_CANDIDATE_COUNT: '15',
        RETRIEVAL_RRF_CONSTANT: '7',
      }),
    ).toEqual({
      candidateCount: 15,
      rrfConstant: 7,
    });
  });

  it.each([
    ['RETRIEVAL_CANDIDATE_COUNT', '51'],
    ['RETRIEVAL_RRF_CONSTANT', '0'],
  ])('rejects an invalid %s', (key, value) => {
    expect(() => readRankingOptions({ [key]: value })).toThrow(key);
  });
});
