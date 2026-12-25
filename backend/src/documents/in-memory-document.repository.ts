import type { Document, DocumentChunk, DocumentSummary } from './document';
import { restoreMatches, type DocumentRepository } from './document.repository';
import type { VectorMatch } from '../indexing/vector.repository';
import {
  initialCheckpoint,
  OPERATION_LEASE_MS,
  type IndexingCheckpoint,
  type OperationKind,
  type StoredDocument,
} from './document-storage.types';

// Used only by tests and the isolated evaluation runner.
export const OFFLINE_OWNER = '00000000-0000-4000-8000-000000000001';

export class InMemoryDocumentRepository implements DocumentRepository {
  private readonly documents = new Map<string, StoredDocument>();

  save(
    document: Document,
    chunks: DocumentChunk[],
    ownerId: string,
  ): Promise<Document> {
    this.documents.set(document.id, {
      document,
      chunks,
      ownerId,
      checkpoint: initialCheckpoint(document.id, chunks.length),
    });
    return Promise.resolve(document);
  }

  findAll(ownerId: string): Promise<DocumentSummary[]> {
    return Promise.resolve(
      [...this.documents.values()]
        .filter((row) => row.ownerId === ownerId && !row.deleting)
        .map(({ document: { id, title, createdAt } }) => ({
          id,
          title,
          createdAt,
        })),
    );
  }

  async findById(id: string, ownerId: string): Promise<Document | undefined> {
    return (await this.read(id, ownerId))?.document;
  }

  async findChunksByDocumentId(
    id: string,
    ownerId: string,
  ): Promise<DocumentChunk[] | undefined> {
    return (await this.read(id, ownerId))?.chunks;
  }

  read(
    id: string,
    ownerId: string,
    includeDeleting = false,
  ): Promise<StoredDocument | undefined> {
    const row = this.documents.get(id);
    return Promise.resolve(
      row?.ownerId === ownerId && (includeDeleting || !row.deleting)
        ? row
        : undefined,
    );
  }

  listOwners(): Promise<string[]> {
    return Promise.resolve([
      ...new Set(
        [...this.documents.values()]
          .filter((row) => !row.deleting)
          .map((row) => row.ownerId),
      ),
    ]);
  }

  async activeIds(ownerId: string, ids: string[]): Promise<string[]> {
    const rows = await Promise.all(ids.map((id) => this.read(id, ownerId)));
    return rows.flatMap((row) => (row ? [row.document.id] : []));
  }

  async resolveMatches(
    ownerId: string,
    matches: VectorMatch[],
  ): Promise<VectorMatch[]> {
    const ids = [...new Set(matches.map(({ documentId }) => documentId))];
    const rows = await Promise.all(ids.map((id) => this.read(id, ownerId)));
    return restoreMatches(
      matches,
      rows.filter((row) => row !== undefined),
    );
  }

  claim(
    id: string,
    ownerId: string,
    kind: OperationKind,
    token: string,
  ): Promise<StoredDocument | undefined> {
    const row = this.documents.get(id);
    if (
      !row ||
      row.ownerId !== ownerId ||
      (row.operation && row.operation.expiresAt.getTime() > Date.now()) ||
      (kind === 'index' &&
        (row.deleting || row.checkpoint.status.status === 'indexed'))
    )
      return Promise.resolve(undefined);
    const claimed = {
      ...row,
      deleting: kind === 'delete',
      operation: {
        token,
        expiresAt: new Date(Date.now() + OPERATION_LEASE_MS),
      },
    };
    this.documents.set(id, claimed);
    return Promise.resolve(claimed);
  }

  checkpoint(
    id: string,
    ownerId: string,
    token: string,
    checkpoint: IndexingCheckpoint,
  ): Promise<boolean> {
    const row = this.documents.get(id);
    if (
      !row ||
      row.ownerId !== ownerId ||
      row.deleting ||
      row.operation?.token !== token
    )
      return Promise.resolve(false);
    this.documents.set(id, {
      ...row,
      checkpoint,
      operation: {
        token,
        expiresAt: new Date(Date.now() + OPERATION_LEASE_MS),
      },
    });
    return Promise.resolve(true);
  }

  release(id: string, ownerId: string, token: string): Promise<void> {
    const row = this.documents.get(id);
    if (row?.ownerId === ownerId && row.operation?.token === token)
      this.documents.set(id, { ...row, operation: undefined });
    return Promise.resolve();
  }

  renew(id: string, ownerId: string, token: string): Promise<boolean> {
    const row = this.documents.get(id);
    if (row?.ownerId !== ownerId || row.operation?.token !== token)
      return Promise.resolve(false);
    this.documents.set(id, {
      ...row,
      operation: {
        token,
        expiresAt: new Date(Date.now() + OPERATION_LEASE_MS),
      },
    });
    return Promise.resolve(true);
  }

  finishDeletion(id: string, ownerId: string, token: string): Promise<boolean> {
    const row = this.documents.get(id);
    return Promise.resolve(
      row?.ownerId === ownerId &&
        row.deleting === true &&
        row.operation?.token === token &&
        this.documents.delete(id),
    );
  }
}
