import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';

export class CreateDocumentDto {
  @ApiProperty({ example: 'Service agreement', maxLength: 200 })
  @IsString()
  @Matches(/\S/, { message: 'title must contain non-whitespace text' })
  @MaxLength(200)
  title!: string;

  @ApiProperty({ example: 'Payment is due within 30 days.' })
  @IsString()
  @Matches(/\S/, { message: 'content must contain non-whitespace text' })
  content!: string;
}
