import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { JwtAuthGuard } from '../../src/auth/auth.guard';
import { accessTokens } from '../../src/auth/auth.module';
import { DOCUMENT_REPOSITORY } from '../../src/documents/document.repository';
import {
  InMemoryDocumentRepository,
  OFFLINE_OWNER,
} from '../../src/documents/in-memory-document.repository';
import { MONGO_CLIENT } from '../../src/storage/mongo.module';

// These suites predate authentication and exercise provider and API contracts with owned fixtures.
export function legacyTestModule(useVectorFixtures = false) {
  const documents = new InMemoryDocumentRepository();
  if (useVectorFixtures) {
    // The vector mocks supply already-owned records without seeding their source documents.
    jest
      .spyOn(documents, 'activeIds')
      .mockImplementation((_owner, ids) => Promise.resolve(ids));
    jest
      .spyOn(documents, 'resolveMatches')
      .mockImplementation((_owner, matches) => Promise.resolve(matches));
  }
  return Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MONGO_CLIENT)
    .useValue({ db: () => ({}), close: () => Promise.resolve() })
    .overrideProvider(DOCUMENT_REPOSITORY)
    .useValue(documents)
    .overrideProvider(JwtService)
    .useValue(accessTokens('fixture-key-with-at-least-32-characters', 900))
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate: (context: import('@nestjs/common').ExecutionContext) => {
        context.switchToHttp().getRequest<{ ownerId: string }>().ownerId =
          OFFLINE_OWNER;
        return true;
      },
    });
}
