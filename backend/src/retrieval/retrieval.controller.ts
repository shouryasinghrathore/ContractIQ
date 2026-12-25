import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, OwnerId } from '../auth/auth.guard';
import { RetrievalService } from './retrieval.service';
import { SearchDto } from './search.dto';

@Controller('retrieval')
@ApiTags('Retrieval')
@Authenticated()
export class RetrievalController {
  constructor(private readonly retrieval: RetrievalService) {}

  @Post('search')
  @HttpCode(200)
  search(@Body() input: SearchDto, @OwnerId() ownerId: string) {
    return this.retrieval.search(input, ownerId);
  }
}
