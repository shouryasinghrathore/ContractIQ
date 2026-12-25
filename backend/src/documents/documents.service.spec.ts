import { NotFoundException } from '@nestjs/common';
import { readIndexingOptions } from '../indexing/indexing-config';
import { IndexingService } from '../indexing/indexing.service';
import type { Document } from './document';
import {
  InMemoryDocumentRepository,
  OFFLINE_OWNER,
} from './in-memory-document.repository';
import { DocumentChunker } from './document-chunker';
import { DocumentsService } from './documents.service';
import { PdfParser } from './pdf-parser';

describe('DocumentsService', () => {
  const document: Document = {
    id: '17f211f6-5fd5-4c39-9073-4b62c23e0001',
    title: 'Service agreement',
    content: 'Payment is due within 30 days.',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  let repository: InMemoryDocumentRepository;
  let service: DocumentsService;

  beforeEach(() => {
    repository = new InMemoryDocumentRepository();
    service = new DocumentsService(
      repository,
      new DocumentChunker(),
      new PdfParser(),
      new IndexingService(
        {
          embedDocuments: jest
            .fn()
            .mockResolvedValue([Array<number>(768).fill(1)]),
        },
        {
          prepare: jest.fn().mockResolvedValue(undefined),
          upsert: jest.fn().mockResolvedValue(undefined),
        },
        readIndexingOptions({}),
        repository,
      ),
      { delete: jest.fn().mockResolvedValue(undefined) },
    );
  });
  afterEach(() => jest.restoreAllMocks());

  it('generates metadata, trims the title, and saves the supplied text unchanged', async () => {
    const save = jest.spyOn(repository, 'save');
    const content = '  Payment terms\n\n  Due within 30 days.\n';

    const saved = await service.create(
      { title: '  Agreement  ', content },
      OFFLINE_OWNER,
    );

    expect(saved.title).toBe('Agreement');
    expect(saved.content).toBe(content);
    expect(saved.id).toMatch(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    );
    expect(new Date(saved.createdAt).toISOString()).toBe(saved.createdAt);
    expect(save.mock.calls).toEqual([
      [
        saved,
        [
          {
            chunkId: expect.stringMatching(/^[a-f0-9-]{36}$/) as unknown,
            documentId: saved.id,
            chunkIndex: 0,
            text: content.trim(),
            createdAt: saved.createdAt,
          },
        ],
        OFFLINE_OWNER,
      ],
    ]);
  });

  it('returns the summaries supplied by the repository', async () => {
    const { id, title, createdAt } = document;
    const summaries = [{ id, title, createdAt }];
    jest.spyOn(repository, 'findAll').mockResolvedValue(summaries);

    await expect(service.findAll(OFFLINE_OWNER)).resolves.toEqual(summaries);
  });

  it('retrieves a document by its ID', async () => {
    const find = jest.spyOn(repository, 'findById').mockResolvedValue(document);

    await expect(service.findById(document.id, OFFLINE_OWNER)).resolves.toEqual(
      document,
    );
    expect(find.mock.calls).toEqual([[document.id, OFFLINE_OWNER]]);
  });

  it('throws when the repository has no matching document', async () => {
    await expect(service.findById(document.id, OFFLINE_OWNER)).rejects.toThrow(
      NotFoundException,
    );
  });
});
