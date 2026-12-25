import type { VectorMatch } from '../indexing/vector.repository';

export function reciprocalRankFusion(
  rankings: readonly (readonly VectorMatch[])[],
  constant: number,
): VectorMatch[] {
  const fused = new Map<
    string,
    { match: VectorMatch; score: number; bestRank: number }
  >();

  for (const ranking of rankings) {
    const seen = new Set<string>();
    for (const [index, match] of ranking.entries()) {
      if (seen.has(match.chunkId)) continue;
      seen.add(match.chunkId);
      const rank = index + 1;
      const contribution = 1 / (constant + rank);
      const existing = fused.get(match.chunkId);
      if (existing) {
        existing.score += contribution;
        existing.bestRank = Math.min(existing.bestRank, rank);
      } else {
        fused.set(match.chunkId, {
          match,
          score: contribution,
          bestRank: rank,
        });
      }
    }
  }

  return [...fused.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.bestRank - b.bestRank ||
        a.match.chunkId.localeCompare(b.match.chunkId),
    )
    .map(({ match, score }) => ({ ...match, score }));
}
