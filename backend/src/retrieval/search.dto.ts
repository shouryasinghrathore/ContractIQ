import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNumber,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { RetrievalScopeDto } from './retrieval-scope.dto';

export class SearchDto extends RetrievalScopeDto {
  @ApiProperty({ example: 'When is payment due?', maxLength: 1000 })
  @IsString()
  @Matches(/\S/, { message: 'query must contain non-whitespace text' })
  @MaxLength(1000)
  query!: string;

  @ApiPropertyOptional({ minimum: -1, maximum: 1 })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsNumber()
  @Min(-1)
  @Max(1)
  minScore?: number;
}
