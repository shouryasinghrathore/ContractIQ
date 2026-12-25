import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { RETRIEVAL_STRATEGIES, type RetrievalStrategy } from './ranking-config';
import { MAX_TOP_K } from './retrieval-config';

export class RetrievalScopeDto {
  @ApiPropertyOptional({ minimum: 1, maximum: MAX_TOP_K, type: 'integer' })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(MAX_TOP_K)
  topK?: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsUUID('4')
  documentId?: string;

  @ApiPropertyOptional({ enum: RETRIEVAL_STRATEGIES, default: 'semantic' })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsIn(RETRIEVAL_STRATEGIES)
  strategy?: RetrievalStrategy;

  @ApiPropertyOptional({ type: Boolean })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  rerank?: boolean;
}
