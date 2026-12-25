import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RetrievalModule } from '../retrieval/retrieval.module';
import { GroqLlmProvider } from './groq-llm.provider';
import { LLM_PROVIDER } from './llm.provider';
import { RAG_OPTIONS, readRagOptions, type RagOptions } from './rag-config';
import { RagController } from './rag.controller';
import { RagService } from './rag.service';

@Module({
  imports: [RetrievalModule, AuthModule],
  controllers: [RagController],
  providers: [
    RagService,
    { provide: RAG_OPTIONS, useFactory: () => readRagOptions(process.env) },
    {
      provide: LLM_PROVIDER,
      inject: [RAG_OPTIONS],
      useFactory: (options: RagOptions) =>
        new GroqLlmProvider(process.env.GROQ_API_KEY?.trim(), options),
    },
  ],
})
export class RagModule {}
