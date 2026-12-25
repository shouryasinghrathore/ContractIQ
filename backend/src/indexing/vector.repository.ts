export const VECTOR_REPOSITORY = Symbol('VECTOR_REPOSITORY');

export interface VectorRecord {
  readonly chunkId: string;
  readonly embedding: number[];
  readonly text: string;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly chunkIndex: number;
  readonly pageNumber?: number;
}

export interface VectorRepository {
  prepare(): Promise<void>;
  upsert(records: VectorRecord[], ownerId: string): Promise<void>;
  delete(ids: string[], ownerId: string): Promise<void>;
  /** Return up to topK matching chunks in descending similarity order. */
  search(query: VectorSearch, ownerId: string): Promise<VectorMatch[]>;
  searchKeywords(query: KeywordSearch, ownerId: string): Promise<VectorMatch[]>;
}

export interface KeywordSearch {
  readonly query: string;
  readonly topK: number;
  readonly documentId?: string;
}

export interface VectorSearch {
  readonly embedding: number[];
  readonly topK: number;
  readonly documentId?: string;
}

export interface VectorMatch extends Omit<VectorRecord, 'embedding'> {
  readonly score: number;
}

export class VectorSearchDisabledError extends Error {
  constructor() {
    super(
      'Vector search is disabled. Configure Gemini and Pinecone to enable it.',
    );
  }
}

export class VectorIndexMismatchError extends Error {
  constructor() {
    super('Vector index embedding configuration does not match');
  }
}

export class VectorRateLimitError extends Error {
  constructor() {
    super('Vector repository rate limit exceeded');
  }
}

export class VectorRecordTooLargeError extends Error {
  constructor() {
    super('A Pinecone document exceeds the size limit');
  }
}
