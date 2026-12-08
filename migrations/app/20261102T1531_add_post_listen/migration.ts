#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/082e8556af38f2e85a61444395db6d9162fd3146540e898bbcc05b8757152f63/contract';
import endContract from '../../snapshots/082e8556af38f2e85a61444395db6d9162fd3146540e898bbcc05b8757152f63/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/8ab7f8447f67920454d209f7e617decd590c2bf7f4549adbe2aca666fe89259c/contract';
import startContract from '../../snapshots/8ab7f8447f67920454d209f7e617decd590c2bf7f4549adbe2aca666fe89259c/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'postListen',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('listenedDuration', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('postId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'postListen',
        index: 'postListen_postId_idx_a7a72715',
        columns: ['postId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'postListen',
        foreignKey: {
          name: 'postListen_postId_fkey',
          columns: ['postId'],
          references: { schema: 'public', table: 'post', columns: ['id'] },
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
