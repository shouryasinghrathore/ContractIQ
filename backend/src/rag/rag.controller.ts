import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, OwnerId } from '../auth/auth.guard';
import { AskDto } from './ask.dto';
import { RagService } from './rag.service';

@Controller('rag')
@ApiTags('RAG')
@Authenticated()
export class RagController {
  constructor(private readonly rag: RagService) {}

  @Post('ask')
  @HttpCode(200)
  ask(@Body() input: AskDto, @OwnerId() ownerId: string) {
    return this.rag.ask(input, ownerId);
  }
}
