import { Module, ValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { integerSetting } from './config/runtime-config';
import { SafeExceptionFilter } from './config/safe-exception.filter';
import { DocumentsModule } from './documents/documents.module';
import { HealthController } from './health/health.controller';
import { RagModule } from './rag/rag.module';
import { RetrievalModule } from './retrieval/retrieval.module';
import { MongoModule } from './storage/mongo.module';

@Module({
  imports: [
    AuthModule,
    MongoModule,
    DocumentsModule,
    RetrievalModule,
    RagModule,
    ThrottlerModule.forRootAsync({
      useFactory: () => {
        integerSetting('AUTH_RATE_LIMIT_MAX', 5, 1, 100);
        return [
          {
            ttl: integerSetting(
              'RATE_LIMIT_WINDOW_MS',
              60_000,
              1_000,
              3_600_000,
            ),
            limit: integerSetting('RATE_LIMIT_MAX', 60, 1, 10_000),
          },
        ];
      },
    }),
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: SafeExceptionFilter },
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: true,
      }),
    },
  ],
})
export class AppModule {}
