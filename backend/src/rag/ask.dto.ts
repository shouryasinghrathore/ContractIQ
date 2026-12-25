import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';
import { RetrievalScopeDto } from '../retrieval/retrieval-scope.dto';

export class AskDto extends RetrievalScopeDto {
  @ApiProperty({ example: 'What is the payment deadline?', maxLength: 1000 })
  @IsString()
  @Matches(/\S/, { message: 'question must contain non-whitespace text' })
  @MaxLength(1000)
  question!: string;
}
