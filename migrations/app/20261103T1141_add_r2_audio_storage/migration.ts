#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/082e8556af38f2e85a61444395db6d9162fd3146540e898bbcc05b8757152f63/contract';
import startContract from '../../snapshots/082e8556af38f2e85a61444395db6d9162fd3146540e898bbcc05b8757152f63/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/3a4b9c716b8f92d7d5868bf2af473a86c9a2f2267538a1f023362d7a12c059c2/contract';
import endContract from '../../snapshots/3a4b9c716b8f92d7d5868bf2af473a86c9a2f2267538a1f023362d7a12c059c2/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'audio',
        column: col('storageKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'audio',
        column: col('storageProvider', 'text', {
          notNull: true,
          default: lit('cloudinary'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.dropNotNull({ schema: 'public', table: 'audio', column: 'audioRef' }),
      this.dropNotNull({ schema: 'public', table: 'audio', column: 'cloudinaryPublicId' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
