#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/4ae424b71d69fb959820f1fe9ce6b923263a62efa7278a4f1a290ff20f4a95d1/contract';
import endContract from '../../snapshots/4ae424b71d69fb959820f1fe9ce6b923263a62efa7278a4f1a290ff20f4a95d1/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/8fb9f04a39e8bad3b79dc42b5b595299b5beaece7b9aa1551c4274c79c799a84/contract';
import startContract from '../../snapshots/8fb9f04a39e8bad3b79dc42b5b595299b5beaece7b9aa1551c4274c79c799a84/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'user',
        column: col('role', 'text', {
          notNull: true,
          default: lit('USER'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
