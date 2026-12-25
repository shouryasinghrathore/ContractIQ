import {
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { MongoClient } from 'mongodb';
import { requiredEnv } from '../indexing/indexing-config';

export const MONGO_DB = Symbol('MONGO_DB');
export const MONGO_CLIENT = Symbol('MONGO_CLIENT');

@Injectable()
class MongoShutdown implements OnApplicationShutdown {
  constructor(@Inject(MONGO_CLIENT) private readonly client: MongoClient) {}
  async onApplicationShutdown() {
    await this.client.close();
  }
}

@Module({
  providers: [
    {
      provide: MONGO_CLIENT,
      useFactory: async () => {
        const uri = requiredEnv(process.env, 'MONGODB_URI');
        const database = process.env.MONGODB_DATABASE ?? 'contractiq';
        if (
          !/^mongodb(?:\+srv)?:\/\//.test(uri) ||
          !/^[a-zA-Z0-9_-]{1,63}$/.test(database)
        ) {
          throw new Error('Invalid MongoDB configuration');
        }
        let client: MongoClient | undefined;
        try {
          client = new MongoClient(uri, {
            serverSelectionTimeoutMS: 5_000,
            socketTimeoutMS: 15_000,
          });
          await client.connect();
          const db = client.db(database);
          await db
            .collection('users')
            .createIndex({ email: 1 }, { unique: true });
          await db
            .collection('documents')
            .createIndex({ ownerId: 1, deleting: 1, 'document.createdAt': 1 });
          return client;
        } catch {
          await client?.close().catch(() => undefined);
          throw new Error(
            'MongoDB is unavailable or its indexes could not be initialized',
          );
        }
      },
    },
    {
      provide: MONGO_DB,
      inject: [MONGO_CLIENT],
      useFactory: (client: MongoClient) =>
        client.db(process.env.MONGODB_DATABASE ?? 'contractiq'),
    },
    MongoShutdown,
  ],
  exports: [MONGO_DB],
})
export class MongoModule {}
