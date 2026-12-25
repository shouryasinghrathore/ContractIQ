import {
  Pinecone,
  Errors,
  type Index,
  type IndexModel,
  type DocumentRecord,
  type DocumentScoringMethod,
  type DocumentSearchMatch,
} from '@pinecone-database/pinecone';
import type { IndexingOptions } from './indexing-config';
import {
  VectorIndexMismatchError,
  VectorRateLimitError,
  VectorRecordTooLargeError,
  type KeywordSearch,
  type VectorMatch,
  type VectorRecord,
  type VectorRepository,
  type VectorSearch,
} from './vector.repository';

type IndexAccess = Pick<Index, 'namespace'>;
type IndexDescription = Pick<
  IndexModel,
  'deployment' | 'host' | 'readCapacity' | 'schema' | 'status' | 'tags'
>;

const MAX_TEXT_BYTES = 100_000;
const SOURCE_FIELDS = [
  'text',
  'documentId',
  'documentTitle',
  'chunkIndex',
  'pageNumber',
];
// Leave room for the SDK's request envelope under the 2 MB limit.
const MAX_BATCH_BYTES = 1_900_000;

function namespaceMissing(error: unknown): boolean {
  return (
    error instanceof Errors.PineconeApiError &&
    error.status === 404 &&
    error.reason === 'NAMESPACE_NOT_FOUND'
  );
}

export function pineconeIndexName(name: string): string {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,43}[a-z0-9])?$/.test(name)) {
    throw new Error('PINECONE_INDEX must be a valid Pinecone index name');
  }
  return name;
}

export function createPineconeClient(apiKey: string): Pinecone {
  delete process.env.PINECONE_DEBUG;
  delete process.env.PINECONE_DEBUG_CURL;
  return new Pinecone({
    apiKey,
    maxRetries: 2,
    fetchApi: (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const timeout = AbortSignal.timeout(10_000);
      return fetch(input, {
        ...init,
        signal: init?.signal
          ? AbortSignal.any([init.signal, timeout])
          : timeout,
      });
    },
  });
}

export class PineconeVectorRepository implements VectorRepository {
  private index?: Promise<IndexAccess>;

  constructor(
    private readonly client: {
      describeIndex(name: string): Promise<IndexDescription>;
      index(name: string, host: string): IndexAccess;
    },
    private readonly name: string,
    private readonly options: IndexingOptions,
  ) {}

  async prepare(): Promise<void> {
    await this.getIndex();
  }

  async upsert(records: VectorRecord[], ownerId: string): Promise<void> {
    if (!records.length) {
      return;
    }
    const mapped = records.map((record): DocumentRecord => {
      if (Buffer.byteLength(record.text) > MAX_TEXT_BYTES) {
        throw new VectorRecordTooLargeError();
      }
      return {
        _id: record.chunkId,
        embedding: record.embedding,
        text: record.text,
        documentId: record.documentId,
        documentTitle: record.documentTitle,
        chunkIndex: record.chunkIndex,
        ...(record.pageNumber === undefined
          ? {}
          : { pageNumber: record.pageNumber }),
      };
    });

    const index = await this.forOwner(ownerId);
    let batch: DocumentRecord[] = [];
    let bytes = 0;
    try {
      for (const record of mapped) {
        const recordBytes = Buffer.byteLength(JSON.stringify(record)) + 1;
        if (recordBytes > MAX_BATCH_BYTES)
          throw new VectorRecordTooLargeError();
        if (
          batch.length === 1_000 ||
          (batch.length > 0 && bytes + recordBytes > MAX_BATCH_BYTES)
        ) {
          await this.writeBatch(index, batch);
          batch = [];
          bytes = 0;
        }
        batch.push(record);
        bytes += recordBytes;
      }
      await this.writeBatch(index, batch);
    } catch (error) {
      if (error instanceof Errors.PineconeApiError && error.status === 429) {
        throw new VectorRateLimitError();
      }
      throw error;
    }
  }

  private async writeBatch(
    index: Index,
    documents: DocumentRecord[],
  ): Promise<void> {
    const result = await index.documents.upsert({ documents });
    if (result.upsertedCount !== documents.length) {
      throw new Error(
        'Pinecone did not acknowledge the complete document batch',
      );
    }
  }

  search(
    { embedding, topK, documentId }: VectorSearch,
    ownerId: string,
  ): Promise<VectorMatch[]> {
    return this.searchDocuments(
      { type: 'dense_vector', field: 'embedding', values: embedding },
      topK,
      documentId,
      ownerId,
    );
  }

  searchKeywords(
    { query, topK, documentId }: KeywordSearch,
    ownerId: string,
  ): Promise<VectorMatch[]> {
    return this.searchDocuments(
      { type: 'text', fields: ['text'], query },
      topK,
      documentId,
      ownerId,
    );
  }

  private async searchDocuments(
    scoreBy: DocumentScoringMethod,
    topK: number,
    documentId: string | undefined,
    ownerId: string,
  ): Promise<VectorMatch[]> {
    const index = await this.forOwner(ownerId);
    try {
      const { matches } = await index.documents.search({
        scoreBy: [scoreBy],
        topK,
        includeFields: SOURCE_FIELDS,
        ...(documentId ? { filter: { documentId: { $eq: documentId } } } : {}),
      });
      return matches.map((match) => this.toMatch(match, documentId));
    } catch (error) {
      if (namespaceMissing(error)) return [];
      if (error instanceof Errors.PineconeApiError && error.status === 429) {
        throw new VectorRateLimitError();
      }
      throw error;
    }
  }

  async delete(ids: string[], ownerId: string): Promise<void> {
    if (!ids.length) return;
    const index = await this.forOwner(ownerId);
    try {
      await index.documents.delete({ ids });
    } catch (error) {
      if (!namespaceMissing(error)) throw error;
    }
  }

  private async forOwner(ownerId: string): Promise<Index> {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        ownerId,
      )
    ) {
      throw new Error('A valid owner is required for vector operations');
    }
    return (await this.getIndex()).namespace(`user-${ownerId.toLowerCase()}`);
  }

  private toMatch(
    match: DocumentSearchMatch,
    expectedDocumentId?: string,
  ): VectorMatch {
    const { _id: id, _score: score } = match;
    const { documentId, documentTitle, chunkIndex, text, pageNumber } =
      match as Record<string, unknown>;
    if (
      !id ||
      typeof score !== 'number' ||
      !Number.isFinite(score) ||
      typeof text !== 'string' ||
      !text.trim() ||
      typeof documentId !== 'string' ||
      !documentId ||
      (expectedDocumentId !== undefined && documentId !== expectedDocumentId) ||
      typeof documentTitle !== 'string' ||
      !documentTitle.trim() ||
      typeof chunkIndex !== 'number' ||
      !Number.isSafeInteger(chunkIndex) ||
      chunkIndex < 0 ||
      (pageNumber !== undefined &&
        (typeof pageNumber !== 'number' ||
          !Number.isSafeInteger(pageNumber) ||
          pageNumber < 1))
    ) {
      throw new Error('Pinecone returned invalid match metadata or score');
    }
    return {
      chunkId: id,
      score,
      text,
      documentId,
      documentTitle,
      chunkIndex,
      ...(pageNumber === undefined ? {} : { pageNumber }),
    };
  }

  private getIndex(): Promise<IndexAccess> {
    this.index ??= this.openIndex().catch((error: unknown) => {
      this.index = undefined;
      if (error instanceof Errors.PineconeApiError && error.status === 429) {
        throw new VectorRateLimitError();
      }
      throw error;
    });
    return this.index;
  }

  private async openIndex(): Promise<IndexAccess> {
    const description = await this.client.describeIndex(this.name);
    const { deployment, readCapacity, schema, tags } = description;
    const dense = schema.fields.embedding;
    const text = schema.fields.text;
    if (
      deployment.deploymentType !== 'managed' ||
      deployment.cloud !== 'aws' ||
      deployment.region !== 'us-east-1' ||
      readCapacity?.mode === 'Dedicated' ||
      !text ||
      !('type' in text) ||
      text.type !== 'string' ||
      !text.fullTextSearch ||
      !dense ||
      !('type' in dense) ||
      dense.type !== 'dense_vector' ||
      dense.dimension !== this.options.dimensions ||
      dense.metric !== 'cosine' ||
      tags?.contractiq_embedding_model !== this.options.model ||
      tags.contractiq_input_version !== '1'
    ) {
      throw new VectorIndexMismatchError();
    }
    if (!description.status.ready || !description.host) {
      throw new Error('Pinecone index is not ready');
    }
    return this.client.index(this.name, description.host);
  }
}
