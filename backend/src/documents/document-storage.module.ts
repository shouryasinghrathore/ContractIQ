import { Module } from '@nestjs/common';
import { MongoModule } from '../storage/mongo.module';
import { DOCUMENT_REPOSITORY } from './document.repository';
import { MongoDocumentRepository } from './mongo-document.repository';

@Module({
  imports: [MongoModule],
  providers: [
    { provide: DOCUMENT_REPOSITORY, useClass: MongoDocumentRepository },
  ],
  exports: [DOCUMENT_REPOSITORY],
})
export class DocumentStorageModule {}
