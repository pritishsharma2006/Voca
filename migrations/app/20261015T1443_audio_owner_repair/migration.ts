#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4ae424b71d69fb959820f1fe9ce6b923263a62efa7278a4f1a290ff20f4a95d1/contract';
import startContract from '../../snapshots/4ae424b71d69fb959820f1fe9ce6b923263a62efa7278a4f1a290ff20f4a95d1/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/8ab7f8447f67920454d209f7e617decd590c2bf7f4549adbe2aca666fe89259c/contract';
import endContract from '../../snapshots/8ab7f8447f67920454d209f7e617decd590c2bf7f4549adbe2aca666fe89259c/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';
import postgres from '@prisma/orm-postgres/runtime';

const db = postgres<End>({ contractJson: endContract });

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'audio',
        column: col('userId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.dataTransform(endContract, 'backfill-audio-userId', {
        check: () =>
          db.raw.sql`
            SELECT a.id
            FROM public.audio AS a
            WHERE a."userId" IS NULL
            LIMIT 1
          `
            .returnsRow({ id: 'pg/int4@1' })
            .build(),
        run: [
          () =>
            db.raw.sql`
              UPDATE public.audio AS a
              SET "userId" = p."userId"
              FROM public.post AS p
              WHERE p."audioId" = a.id
                AND a."userId" IS NULL
            `.affectedCount().build(),
        ],
      }),
      this.setNotNull({ schema: 'public', table: 'audio', column: 'userId' }),
      this.createIndex({
        schema: 'public',
        table: 'audio',
        index: 'audio_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'audio',
        foreignKey: {
          name: 'audio_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
