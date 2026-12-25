import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DocumentStorageModule } from '../documents/document-storage.module';
import { IndexingModule } from '../indexing/indexing.module';
import { KeywordSearchService } from './keyword-search.service';
import { RANKING_OPTIONS, readRankingOptions } from './ranking-config';
import { LexicalReranker, RERANKER_PROVIDER } from './reranker.provider';
import { RETRIEVAL_OPTIONS, readRetrievalOptions } from './retrieval-config';
import { RetrievalController } from './retrieval.controller';
import { RetrievalService } from './retrieval.service';
import { SemanticSearchService } from './semantic-search.service';

@Module({
  imports: [IndexingModule, DocumentStorageModule, AuthModule],
  controllers: [RetrievalController],
  providers: [
    RetrievalService,
    SemanticSearchService,
    KeywordSearchService,
    { provide: RERANKER_PROVIDER, useClass: LexicalReranker },
    {
      provide: RANKING_OPTIONS,
      useFactory: () => readRankingOptions(process.env),
    },
    {
      provide: RETRIEVAL_OPTIONS,
      useFactory: () => readRetrievalOptions(process.env),
    },
  ],
  exports: [RetrievalService],
})
export class RetrievalModule {}
