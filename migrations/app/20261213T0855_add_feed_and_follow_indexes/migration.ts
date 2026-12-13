#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/a6ad4a907408e00bd18314699c16dad9d76f52bc255a908546ad7fcec9815f62/contract';
import startContract from '../../snapshots/a6ad4a907408e00bd18314699c16dad9d76f52bc255a908546ad7fcec9815f62/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/de5f41466c33994708021134702584e6a65ed2f152d6687487455326fe1f44b3/contract';
import endContract from '../../snapshots/de5f41466c33994708021134702584e6a65ed2f152d6687487455326fe1f44b3/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'follow',
        index: 'follow_followingId_id_idx_15ba9548',
        columns: ['followingId', 'id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'post',
        index: 'post_status_visibility_createdAt_idx_fc8dc8a1',
        columns: ['status', 'visibility', 'createdAt'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
