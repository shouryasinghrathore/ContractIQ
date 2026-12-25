import { Inject, Injectable, PayloadTooLargeException } from '@nestjs/common';
import { BSON, type Collection, type Db, type Filter } from 'mongodb';
import { MONGO_DB } from '../storage/mongo.module';
import type { Document, DocumentChunk, DocumentSummary } from './document';
import { restoreMatches, type DocumentRepository } from './document.repository';
import type { VectorMatch } from '../indexing/vector.repository';
import {
  initialCheckpoint,
  OPERATION_LEASE_MS,
  type IndexingCheckpoint,
  type OperationKind,
  type StoredDocument,
} from './document-storage.types';

type MongoDocument = StoredDocument & { _id: string };

@Injectable()
export class MongoDocumentRepository implements DocumentRepository {
  private readonly documents: Collection<MongoDocument>;

  constructor(@Inject(MONGO_DB) db: Db) {
    this.documents = db.collection<MongoDocument>('documents');
  }

  async save(
    document: Document,
    chunks: DocumentChunk[],
    ownerId: string,
  ): Promise<Document> {
    const record: MongoDocument = {
      _id: document.id,
      ownerId,
      document,
      chunks,
      checkpoint: initialCheckpoint(document.id, chunks.length),
    };
    // Reserve space under MongoDB's 16 MiB BSON limit for the embedding checkpoint.
    if (BSON.calculateObjectSize(record) > 10 * 1024 * 1024) {
      throw new PayloadTooLargeException(
        'Extracted document and chunks exceed the storage limit',
      );
    }
    await this.documents.insertOne(record);
    return document;
  }

  async findAll(ownerId: string): Promise<DocumentSummary[]> {
    const rows = await this.documents
      .find({ ownerId, deleting: { $ne: true } })
      .project<{ document: DocumentSummary }>({
        _id: 0,
        'document.id': 1,
        'document.title': 1,
        'document.createdAt': 1,
      })
      .sort({ 'document.createdAt': 1, _id: 1 })
      .toArray();
    return rows.map(({ document }) => document);
  }

  async findById(id: string, ownerId: string): Promise<Document | undefined> {
    const row = await this.documents.findOne<{ document: Document }>(
      { _id: id, ownerId, deleting: { $ne: true } },
      { projection: { document: 1 } },
    );
    return row?.document;
  }

  async findChunksByDocumentId(
    id: string,
    ownerId: string,
  ): Promise<DocumentChunk[] | undefined> {
    const row = await this.documents.findOne<{ chunks: DocumentChunk[] }>(
      { _id: id, ownerId, deleting: { $ne: true } },
      { projection: { chunks: 1 } },
    );
    return row?.chunks;
  }

  async read(
    id: string,
    ownerId: string,
    includeDeleting = false,
  ): Promise<StoredDocument | undefined> {
    return (
      (await this.documents.findOne({
        _id: id,
        ownerId,
        ...(includeDeleting ? {} : { deleting: { $ne: true } }),
      })) ?? undefined
    );
  }

  async activeIds(ownerId: string, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    return this.documents.distinct('_id', {
      ownerId,
      _id: { $in: ids },
      deleting: { $ne: true },
    });
  }

  async resolveMatches(
    ownerId: string,
    matches: VectorMatch[],
  ): Promise<VectorMatch[]> {
    if (!matches.length) return [];
    const rows = await this.documents
      .aggregate<{ document: DocumentSummary; chunks: DocumentChunk[] }>([
        {
          $match: {
            ownerId,
            deleting: { $ne: true },
            _id: {
              $in: [...new Set(matches.map(({ documentId }) => documentId))],
            },
          },
        },
        {
          $project: {
            _id: 0,
            'document.id': 1,
            'document.title': 1,
            chunks: {
              $filter: {
                input: '$chunks',
                as: 'chunk',
                cond: {
                  $in: [
                    '$$chunk.chunkId',
                    matches.map(({ chunkId }) => chunkId),
                  ],
                },
              },
            },
          },
        },
      ])
      .toArray();
    return restoreMatches(matches, rows);
  }

  async claim(
    id: string,
    ownerId: string,
    kind: OperationKind,
    token: string,
  ): Promise<StoredDocument | undefined> {
    const filter: Filter<MongoDocument> = {
      _id: id,
      ownerId,
      $or: [
        { operation: { $exists: false } },
        { 'operation.expiresAt': { $lte: new Date() } },
      ],
      ...(kind === 'index'
        ? {
            deleting: { $ne: true },
            'checkpoint.status.status': { $ne: 'indexed' },
          }
        : {}),
    };
    const operation = {
      token,
      expiresAt: new Date(Date.now() + OPERATION_LEASE_MS),
    };
    return (
      (await this.documents.findOneAndUpdate(
        filter,
        {
          $set: { operation, ...(kind === 'delete' ? { deleting: true } : {}) },
        },
        { returnDocument: 'after' },
      )) ?? undefined
    );
  }

  async checkpoint(
    id: string,
    ownerId: string,
    token: string,
    checkpoint: IndexingCheckpoint,
  ): Promise<boolean> {
    const result = await this.documents.updateOne(
      { _id: id, ownerId, 'operation.token': token, deleting: { $ne: true } },
      {
        $set: {
          checkpoint,
          'operation.expiresAt': new Date(Date.now() + OPERATION_LEASE_MS),
        },
      },
    );
    return result.matchedCount === 1;
  }

  async release(id: string, ownerId: string, token: string): Promise<void> {
    await this.documents.updateOne(
      { _id: id, ownerId, 'operation.token': token },
      { $unset: { operation: '' } },
    );
  }

  async renew(id: string, ownerId: string, token: string): Promise<boolean> {
    return (
      (
        await this.documents.updateOne(
          { _id: id, ownerId, 'operation.token': token },
          {
            $set: {
              'operation.expiresAt': new Date(Date.now() + OPERATION_LEASE_MS),
            },
          },
        )
      ).matchedCount === 1
    );
  }

  async finishDeletion(
    id: string,
    ownerId: string,
    token: string,
  ): Promise<boolean> {
    return (
      (
        await this.documents.deleteOne({
          _id: id,
          ownerId,
          'operation.token': token,
          deleting: true,
        })
      ).deletedCount === 1
    );
  }
}
