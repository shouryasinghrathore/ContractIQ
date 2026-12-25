import type { VectorMatch } from '../indexing/vector.repository';
import { reciprocalRankFusion } from './reciprocal-rank-fusion';

describe('reciprocalRankFusion', () => {
  const match = (
    chunkId: string,
    score: number,
    text = chunkId,
  ): VectorMatch => ({
    chunkId,
    score,
    text,
    documentId: 'document-1',
    documentTitle: 'Agreement',
    chunkIndex: 0,
  });

  it('uses ranks only, counts a chunk once per list, and keeps local metadata on overlap', () => {
    const keyword = [
      match('exact', 22),
      match('both', 11, 'local'),
      match('both', 10),
    ];
    const semantic = [match('both', 0.94, 'remote'), match('paraphrase', 0.87)];

    const results = reciprocalRankFusion([keyword, semantic], 60);

    expect(results.map(({ chunkId }) => chunkId)).toEqual([
      'both',
      'exact',
      'paraphrase',
    ]);
    expect(results[0].text).toBe('local');
    expect(results[0].score).toBeCloseTo(1 / 62 + 1 / 61);
    expect(results[1].score).toBeCloseTo(1 / 61);
    expect(results[2].score).toBeCloseTo(1 / 62);
  });

  it('honors the constant and handles empty or one-sided results', () => {
    expect(reciprocalRankFusion([[], []], 10)).toEqual([]);
    expect(reciprocalRankFusion([[], [match('remote-only', 0.9)]], 10)).toEqual(
      [match('remote-only', 1 / 11)],
    );
  });
});
