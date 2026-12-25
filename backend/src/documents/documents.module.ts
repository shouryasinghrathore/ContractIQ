import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { IndexingModule } from '../indexing/indexing.module';
import { DocumentChunker } from './document-chunker';
import { DocumentStorageModule } from './document-storage.module';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { PdfParser } from './pdf-parser';

@Module({
  imports: [IndexingModule, DocumentStorageModule, AuthModule],
  controllers: [DocumentsController],
  providers: [
    DocumentsService,
    PdfParser,
    {
      provide: DocumentChunker,
      useFactory: () =>
        new DocumentChunker(
          process.env.DOCUMENT_CHUNK_SIZE?.trim()
            ? Number(process.env.DOCUMENT_CHUNK_SIZE)
            : undefined,
          process.env.DOCUMENT_CHUNK_OVERLAP?.trim()
            ? Number(process.env.DOCUMENT_CHUNK_OVERLAP)
            : undefined,
        ),
    },
  ],
})
export class DocumentsModule {}
