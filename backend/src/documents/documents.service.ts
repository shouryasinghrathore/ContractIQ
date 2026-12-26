import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { IndexingService } from '../indexing/indexing.service';
import {
  VECTOR_REPOSITORY,
  type VectorRepository,
} from '../indexing/vector.repository';
import { containsPromptInjection } from '../rag/prompt-injection';
import type {
  Document,
  DocumentChunk,
  DocumentSection,
  DocumentSummary,
} from './document';
import { DocumentChunker } from './document-chunker';
import type { IndexingStatus } from './document-storage.types';
import {
  DOCUMENT_REPOSITORY,
  type DocumentRepository,
} from './document.repository';
import type { CreateDocumentDto } from './dto/create-document.dto';
import { PdfParser } from './pdf-parser';

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(DOCUMENT_REPOSITORY)
    private readonly repository: DocumentRepository,
    private readonly chunker: DocumentChunker,
    private readonly pdfParser: PdfParser,
    private readonly indexing: IndexingService,
    @Inject(VECTOR_REPOSITORY)
    private readonly vectors: Pick<VectorRepository, 'delete'>,
  ) {}

  create(input: CreateDocumentDto, ownerId: string): Promise<Document> {
    return this.ingest(ownerId, input.title.trim(), input.content, [
      { text: input.content },
    ]);
  }

  async uploadPdf(
    fileName: string,
    data: Buffer,
    ownerId: string,
  ): Promise<Document> {
    if (!/\.pdf$/i.test(fileName)) {
      throw new UnsupportedMediaTypeException(
        'The uploaded file must have a .pdf extension',
      );
    }
    const pages = await this.pdfParser.parse(data);
    const title = fileName.replace(/\.pdf$/i, '').trim();
    return this.ingest(
      ownerId,
      Array.from(title).slice(0, 200).join('') || 'Uploaded PDF',
      pages.map(({ text }) => text).join('\n\n'),
      pages,
    );
  }

  findAll(ownerId: string): Promise<DocumentSummary[]> {
    return this.repository.findAll(ownerId);
  }

  async findById(id: string, ownerId: string): Promise<Document> {
    const document = await this.repository.findById(id, ownerId);
    if (!document) {
      throw new NotFoundException('Document not found');
    }

    return document;
  }

  async findChunksByDocumentId(
    id: string,
    ownerId: string,
  ): Promise<DocumentChunk[]> {
    const chunks = await this.repository.findChunksByDocumentId(id, ownerId);
    if (!chunks) {
      throw new NotFoundException('Document not found');
    }

    return chunks;
  }

  getIndexingStatus(id: string, ownerId: string): Promise<IndexingStatus> {
    return this.indexing.getStatus(id, ownerId);
  }

  retryIndexing(id: string, ownerId: string): Promise<IndexingStatus> {
    return this.indexing.index(id, ownerId);
  }

  async delete(id: string, ownerId: string): Promise<void> {
    if (!(await this.repository.read(id, ownerId, true))) {
      throw new NotFoundException('Document not found');
    }
    const token = randomUUID();
    const row = await this.repository.claim(id, ownerId, 'delete', token);
    if (!row)
      throw new ConflictException(
        'A document operation is already in progress',
      );
    try {
      if (row.checkpoint.configuration) {
        if (
          row.checkpoint.indexName !==
          (process.env.PINECONE_INDEX?.trim() || undefined)
        )
          throw new Error('Original vector index is required');
        const ids = row.chunks.map(({ chunkId }) => chunkId);
        for (let offset = 0; offset < ids.length; offset += 1000) {
          if (!(await this.repository.renew(id, ownerId, token)))
            throw new Error('Lost deletion lease');
          await this.vectors.delete(ids.slice(offset, offset + 1000), ownerId);
        }
      }
      if (!(await this.repository.finishDeletion(id, ownerId, token)))
        throw new Error('Lost deletion lease');
    } catch {
      // The tombstone keeps the document hidden. Retrying DELETE replays idempotent vector deletes.
      await this.repository.release(id, ownerId, token).catch(() => undefined);
      throw new ServiceUnavailableException(
        'Document deletion incomplete. Retry DELETE.',
      );
    }
  }

  private async ingest(
    ownerId: string,
    title: string,
    content: string,
    sections: DocumentSection[],
  ): Promise<Document> {
    if (containsPromptInjection(title) || containsPromptInjection(content)) {
      throw new UnprocessableEntityException(
        'Document rejected because it contains suspected prompt injection',
      );
    }
    const document = {
      id: randomUUID(),
      title,
      content,
      createdAt: new Date().toISOString(),
    };
    const chunks = (await this.chunker.split(sections)).map(
      (section, chunkIndex): DocumentChunk => ({
        ...section,
        chunkId: randomUUID(),
        documentId: document.id,
        chunkIndex,
        createdAt: document.createdAt,
      }),
    );
    const saved = await this.repository.save(document, chunks, ownerId);
    await this.indexing.index(saved.id, ownerId);
    return saved;
  }
}
