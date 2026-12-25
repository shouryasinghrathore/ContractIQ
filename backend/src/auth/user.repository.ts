import { Inject, Injectable } from '@nestjs/common';
import { MongoServerError, type Db } from 'mongodb';
import { MONGO_DB } from '../storage/mongo.module';

export const USER_REPOSITORY = Symbol('USER_REPOSITORY');
export interface StoredUser {
  readonly _id: string;
  readonly email: string;
  readonly salt: string;
  readonly passwordHash: string;
}

export interface UserRepository {
  create(user: StoredUser): Promise<boolean>;
  findByEmail(email: string): Promise<StoredUser | null>;
}

@Injectable()
export class MongoUserRepository implements UserRepository {
  constructor(@Inject(MONGO_DB) private readonly db: Db) {}

  async create(user: StoredUser): Promise<boolean> {
    try {
      await this.db.collection<StoredUser>('users').insertOne(user);
      return true;
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000)
        return false;
      throw error;
    }
  }

  findByEmail(email: string): Promise<StoredUser | null> {
    return this.db.collection<StoredUser>('users').findOne({ email });
  }
}
