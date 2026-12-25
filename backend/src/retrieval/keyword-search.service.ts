import { Inject, Injectable } from '@nestjs/common';
import {
  VECTOR_REPOSITORY,
  type VectorRepository,
} from '../indexing/vector.repository';

@Injectable()
export class KeywordSearchService {
  constructor(
    @Inject(VECTOR_REPOSITORY)
    private readonly index: Pick<VectorRepository, 'searchKeywords'>,
  ) {}

  search(
    query: string,
    topK: number,
    documentId: string | undefined,
    ownerId: string,
  ) {
    return this.index.searchKeywords({ query, topK, documentId }, ownerId);
  }
}
