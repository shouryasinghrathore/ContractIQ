import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  PayloadTooLargeException,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiNoContentResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Authenticated, OwnerId } from '../auth/auth.guard';
import type { Document, DocumentChunk, DocumentSummary } from './document';
import type { IndexingStatus } from './document-storage.types';
import { DocumentsService } from './documents.service';
import { CreateDocumentDto } from './dto/create-document.dto';

const MAX_PDF_BYTES = 10 * 1024 * 1024;

@Controller('documents')
@ApiTags('Documents')
@Authenticated()
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Post()
  create(
    @Body() input: CreateDocumentDto,
    @OwnerId() ownerId: string,
  ): Promise<Document> {
    return this.documents.create(input, ownerId);
  }

  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      // Multer rejects at the configured limit, so allow exactly 10 MiB.
      limits: { fileSize: MAX_PDF_BYTES + 1, files: 1, fields: 0 },
      defParamCharset: 'utf8',
    }),
  )
  upload(
    @OwnerId() ownerId: string,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<Document> {
    if (!file) {
      throw new BadRequestException('A PDF file is required in the file field');
    }
    if (file.size > MAX_PDF_BYTES) {
      throw new PayloadTooLargeException('PDF uploads are limited to 10 MiB');
    }
    return this.documents.uploadPdf(file.originalname, file.buffer, ownerId);
  }

  @Get()
  findAll(@OwnerId() ownerId: string): Promise<DocumentSummary[]> {
    return this.documents.findAll(ownerId);
  }

  @Get(':id')
  findById(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @OwnerId() ownerId: string,
  ): Promise<Document> {
    return this.documents.findById(id.toLowerCase(), ownerId);
  }

  @Get(':id/chunks')
  findChunks(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @OwnerId() ownerId: string,
  ): Promise<DocumentChunk[]> {
    return this.documents.findChunksByDocumentId(id.toLowerCase(), ownerId);
  }

  @Get(':id/indexing')
  getIndexingStatus(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @OwnerId() ownerId: string,
  ): Promise<IndexingStatus> {
    return this.documents.getIndexingStatus(id.toLowerCase(), ownerId);
  }

  @Post(':id/indexing/retry')
  @HttpCode(200)
  retryIndexing(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @OwnerId() ownerId: string,
  ): Promise<IndexingStatus> {
    return this.documents.retryIndexing(id.toLowerCase(), ownerId);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Document and its vectors deleted' })
  delete(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @OwnerId() ownerId: string,
  ): Promise<void> {
    return this.documents.delete(id.toLowerCase(), ownerId);
  }
}
