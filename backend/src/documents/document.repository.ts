import type { Document, DocumentChunk, DocumentSummary } from './document';
import type { VectorMatch } from '../indexing/vector.repository';
import type {
  IndexingCheckpoint,
  OperationKind,
  StoredDocument,
} from './document-storage.types';

export const DOCUMENT_REPOSITORY = Symbol('DOCUMENT_REPOSITORY');

export interface DocumentRepository {
  save(
    document: Document,
    chunks: DocumentChunk[],
    ownerId: string,
  ): Promise<Document>;
  findAll(ownerId: string): Promise<DocumentSummary[]>;
  findById(id: string, ownerId: string): Promise<Document | undefined>;
  findChunksByDocumentId(
    id: string,
    ownerId: string,
  ): Promise<DocumentChunk[] | undefined>;
  read(
    id: string,
    ownerId: string,
    includeDeleting?: boolean,
  ): Promise<StoredDocument | undefined>;
  activeIds(ownerId: string, ids: string[]): Promise<string[]>;
  resolveMatches(
    ownerId: string,
    matches: VectorMatch[],
  ): Promise<VectorMatch[]>;
  claim(
    id: string,
    ownerId: string,
    kind: OperationKind,
    token: string,
  ): Promise<StoredDocument | undefined>;
  checkpoint(
    id: string,
    ownerId: string,
    token: string,
    checkpoint: IndexingCheckpoint,
  ): Promise<boolean>;
  release(id: string, ownerId: string, token: string): Promise<void>;
  renew(id: string, ownerId: string, token: string): Promise<boolean>;
  finishDeletion(id: string, ownerId: string, token: string): Promise<boolean>;
}

export function restoreMatches(
  matches: VectorMatch[],
  rows: { document: Pick<Document, 'id' | 'title'>; chunks: DocumentChunk[] }[],
): VectorMatch[] {
  const sources = new Map(
    rows.flatMap(({ document, chunks }) =>
      chunks.map(
        ({ chunkId, chunkIndex, text, pageNumber }) =>
          [
            chunkId,
            {
              chunkId,
              chunkIndex,
              text,
              documentId: document.id,
              documentTitle: document.title,
              ...(pageNumber === undefined ? {} : { pageNumber }),
            },
          ] as const,
      ),
    ),
  );
  return matches.flatMap(({ chunkId, documentId, score }) => {
    const source = sources.get(chunkId);
    return source?.documentId === documentId ? [{ ...source, score }] : [];
  });
}
