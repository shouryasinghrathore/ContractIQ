import MiniSearch from 'minisearch';
import type { InMemoryDocumentRepository } from '../documents/in-memory-document.repository';
import type { VectorMatch } from '../indexing/vector.repository';
import { keywordTokens } from '../retrieval/keyword-tokens';

type IndexedChunk = Omit<VectorMatch, 'score'>;

class OwnerIndex {
  readonly index = new MiniSearch<IndexedChunk>({
    idField: 'chunkId',
    fields: ['text'],
    tokenize: keywordTokens,
    searchOptions: { prefix: false, fuzzy: false },
  });
  readonly chunks = new Map<string, IndexedChunk>();
  readonly indexedDocuments = new Map<string, IndexedChunk[]>();
  refresh?: Promise<void>;
}

export class OfflineKeywordSearch {
  private readonly owners = new Map<string, OwnerIndex>();

  constructor(
    private readonly documents: Pick<
      InMemoryDocumentRepository,
      'findAll' | 'findChunksByDocumentId' | 'listOwners'
    >,
  ) {}

  async warmup(): Promise<void> {
    for (const ownerId of await this.documents.listOwners())
      await this.refreshOwner(ownerId);
  }

  async search(
    query: string,
    topK: number,
    documentId: string | undefined,
    ownerId: string,
  ): Promise<VectorMatch[]> {
    const owner = await this.refreshOwner(ownerId);
    return owner.index
      .search(query, {
        filter: ({ id }) =>
          !documentId ||
          owner.chunks.get(String(id))?.documentId === documentId,
      })
      .slice(0, topK)
      .map(({ id, score }) => {
        const chunk = owner.chunks.get(String(id));
        if (!chunk) throw new Error('Missing local keyword metadata');
        return { ...chunk, score };
      });
  }

  private async refreshOwner(ownerId: string): Promise<OwnerIndex> {
    let owner = this.owners.get(ownerId);
    if (!owner) {
      owner = new OwnerIndex();
      this.owners.set(ownerId, owner);
    }
    const current = owner;
    current.refresh ??= this.refresh(ownerId, current).finally(() => {
      current.refresh = undefined;
    });
    await current.refresh;
    return current;
  }

  private async refresh(ownerId: string, owner: OwnerIndex): Promise<void> {
    const documents = await this.documents.findAll(ownerId);
    const liveIds = new Set(documents.map(({ id }) => id));
    for (const [id, records] of owner.indexedDocuments) {
      if (liveIds.has(id)) continue;
      owner.index.removeAll(records);
      for (const record of records) owner.chunks.delete(record.chunkId);
      owner.indexedDocuments.delete(id);
    }
    for (const { id, title } of documents) {
      if (owner.indexedDocuments.has(id)) continue;
      const chunks = await this.documents.findChunksByDocumentId(id, ownerId);
      if (!chunks) continue;
      const records = chunks.map(
        ({ chunkId, documentId, chunkIndex, text, pageNumber }) => ({
          chunkId,
          documentId,
          chunkIndex,
          text,
          documentTitle: title,
          ...(pageNumber === undefined ? {} : { pageNumber }),
        }),
      );
      owner.index.addAll(records);
      for (const record of records) owner.chunks.set(record.chunkId, record);
      owner.indexedDocuments.set(id, records);
    }
  }
}
