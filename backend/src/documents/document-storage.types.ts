import type { Document, DocumentChunk } from './document';

export type IndexingFailure =
  | 'no_chunks'
  | 'embedding_failed'
  | 'embedding_rate_limited'
  | 'invalid_embeddings'
  | 'vector_search_disabled'
  | 'vector_write_failed'
  | 'vector_rate_limited'
  | 'vector_record_too_large'
  | 'index_mismatch';

export interface IndexingStatus {
  readonly documentId: string;
  readonly status: 'pending' | 'indexed' | 'failed';
  readonly indexedChunks: number;
  readonly totalChunks: number;
  readonly error?: IndexingFailure;
}

export interface IndexingCheckpoint {
  readonly status: IndexingStatus;
  readonly configuration?: string;
  readonly indexName?: string;
  readonly unconfirmedEmbeddings?: number[][];
}

export type OperationKind = 'index' | 'delete';
export const OPERATION_LEASE_MS = 300_000;

export interface StoredDocument {
  readonly ownerId: string;
  readonly document: Document;
  readonly chunks: DocumentChunk[];
  readonly checkpoint: IndexingCheckpoint;
  readonly deleting?: boolean;
  readonly operation?: { token: string; expiresAt: Date };
}

export function initialCheckpoint(
  documentId: string,
  totalChunks: number,
): IndexingCheckpoint {
  return {
    status: { documentId, status: 'pending', indexedChunks: 0, totalChunks },
  };
}
