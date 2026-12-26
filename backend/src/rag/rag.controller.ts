import {
  Body,
  Controller,
  HttpCode,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, OwnerId } from '../auth/auth.guard';
import { AskDto } from './ask.dto';
import { containsPromptInjection } from './prompt-injection';
import { RagService } from './rag.service';

@Controller('rag')
@ApiTags('RAG')
@Authenticated()
export class RagController {
  constructor(private readonly rag: RagService) {}

  @Post('ask')
  @HttpCode(200)
  ask(@Body() input: AskDto, @OwnerId() ownerId: string) {
    if (containsPromptInjection(input.question)) {
      throw new UnprocessableEntityException(
        'Question rejected because it contains suspected prompt injection',
      );
    }
    return this.rag.ask(input, ownerId);
  }
}
