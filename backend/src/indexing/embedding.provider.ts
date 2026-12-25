export const EMBEDDING_PROVIDER = Symbol('EMBEDDING_PROVIDER');

export interface EmbeddingProvider {
  embedDocuments(texts: string[], title: string): Promise<number[][]>;
  embedQuery(query: string): Promise<number[]>;
}

export class InvalidEmbeddingError extends Error {
  constructor() {
    super('Embedding provider returned invalid vectors');
  }
}

export class EmbeddingRateLimitError extends Error {
  constructor() {
    super('Embedding provider rate limit exceeded');
  }
}
