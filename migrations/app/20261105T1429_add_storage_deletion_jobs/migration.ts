#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/3a4b9c716b8f92d7d5868bf2af473a86c9a2f2267538a1f023362d7a12c059c2/contract';
import startContract from '../../snapshots/3a4b9c716b8f92d7d5868bf2af473a86c9a2f2267538a1f023362d7a12c059c2/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a6ad4a907408e00bd18314699c16dad9d76f52bc255a908546ad7fcec9815f62/contract';
import endContract from '../../snapshots/a6ad4a907408e00bd18314699c16dad9d76f52bc255a908546ad7fcec9815f62/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, lit, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'storageDeletionJob',
        columns: [
          col('attempts', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('availableAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('cloudinaryPublicId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('completedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('lastError', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('lockedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('lockedBy', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('storageKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('storageProvider', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'storageDeletionJob',
        index: 'storageDeletionJob_status_availableAt_idx_98697328',
        columns: ['status', 'availableAt'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
