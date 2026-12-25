import { Module } from '@nestjs/common';
import { booleanSetting } from '../config/runtime-config';
import { DocumentStorageModule } from '../documents/document-storage.module';
import { EMBEDDING_PROVIDER } from './embedding.provider';
import { GeminiEmbeddingProvider } from './gemini-embedding.provider';
import {
  INDEXING_OPTIONS,
  readIndexingOptions,
  requiredEnv,
  type IndexingOptions,
} from './indexing-config';
import { IndexingService } from './indexing.service';
import {
  PineconeVectorRepository,
  createPineconeClient,
  pineconeIndexName,
} from './pinecone-vector.repository';
import {
  VECTOR_REPOSITORY,
  VectorSearchDisabledError,
} from './vector.repository';

function vectorSearchDisabled(): Promise<never> {
  return Promise.reject(new VectorSearchDisabledError());
}

@Module({
  imports: [DocumentStorageModule],
  providers: [
    IndexingService,
    {
      provide: INDEXING_OPTIONS,
      useFactory: () => readIndexingOptions(process.env),
    },
    {
      provide: EMBEDDING_PROVIDER,
      inject: [INDEXING_OPTIONS],
      useFactory: (options: IndexingOptions) => {
        if (!booleanSetting('VECTOR_SEARCH_ENABLED', true)) {
          return {
            embedDocuments: vectorSearchDisabled,
            embedQuery: vectorSearchDisabled,
          };
        }
        return GeminiEmbeddingProvider.connect(
          requiredEnv(process.env, 'GEMINI_API_KEY'),
          options,
        );
      },
    },
    {
      provide: VECTOR_REPOSITORY,
      inject: [INDEXING_OPTIONS],
      useFactory: (options: IndexingOptions) => {
        if (!booleanSetting('VECTOR_SEARCH_ENABLED', true)) {
          return {
            prepare: vectorSearchDisabled,
            upsert: vectorSearchDisabled,
            search: vectorSearchDisabled,
            searchKeywords: vectorSearchDisabled,
            delete: vectorSearchDisabled,
          };
        }
        const name = pineconeIndexName(
          requiredEnv(process.env, 'PINECONE_INDEX'),
        );
        const client = createPineconeClient(
          requiredEnv(process.env, 'PINECONE_API_KEY'),
        );
        return new PineconeVectorRepository(client, name, options);
      },
    },
  ],
  exports: [IndexingService, EMBEDDING_PROVIDER, VECTOR_REPOSITORY],
})
export class IndexingModule {}
