import type { VectorMatch } from '../indexing/vector.repository';
import { keywordTokens } from './keyword-tokens';

export const RERANKER_PROVIDER = Symbol('RERANKER_PROVIDER');

export interface RerankerProvider {
  /** Return the candidate IDs in their new order. */
  rerank(
    query: string,
    candidates: readonly Pick<VectorMatch, 'chunkId' | 'text'>[],
  ): Promise<string[]>;
}

export class LexicalReranker implements RerankerProvider {
  rerank(
    query: string,
    candidates: readonly Pick<VectorMatch, 'chunkId' | 'text'>[],
  ): Promise<string[]> {
    const queryTokens = keywordTokens(query);
    const queryTerms = new Set(queryTokens);
    const phrase = ` ${queryTokens.join(' ')} `;
    const ordered = candidates
      .map(({ chunkId, text }) => {
        const tokens = keywordTokens(text);
        const terms = new Set(tokens);
        return {
          chunkId,
          coverage: [...queryTerms].filter((term) => terms.has(term)).length,
          phraseMatch:
            queryTokens.length > 1 && ` ${tokens.join(' ')} `.includes(phrase),
        };
      })
      .sort(
        (a, b) =>
          b.coverage - a.coverage ||
          Number(b.phraseMatch) - Number(a.phraseMatch),
      )
      .map(({ chunkId }) => chunkId);
    return Promise.resolve(ordered);
  }
}
