import type {
  KeywordSearch,
  VectorMatch,
  VectorRecord,
} from '../../src/indexing/vector.repository';
import { keywordTokens } from '../../src/retrieval/keyword-tokens';

export function searchStoredRecords(
  input: KeywordSearch,
  records: Iterable<VectorRecord>,
): VectorMatch[] {
  const terms = new Set(keywordTokens(input.query));
  return [...records]
    .filter(
      ({ documentId }) => !input.documentId || input.documentId === documentId,
    )
    .map((record) => ({
      chunkId: record.chunkId,
      documentId: record.documentId,
      documentTitle: record.documentTitle,
      chunkIndex: record.chunkIndex,
      text: record.text,
      pageNumber: record.pageNumber,
      score: [...new Set(keywordTokens(record.text))].filter((term) =>
        terms.has(term),
      ).length,
    }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, input.topK);
}
