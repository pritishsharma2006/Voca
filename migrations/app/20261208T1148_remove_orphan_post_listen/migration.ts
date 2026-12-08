#!/usr/bin/env -S node
import type { Contract } from '../../snapshots/a6ad4a907408e00bd18314699c16dad9d76f52bc255a908546ad7fcec9815f62/contract';
import contract from '../../snapshots/a6ad4a907408e00bd18314699c16dad9d76f52bc255a908546ad7fcec9815f62/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';

export default class RemoveOrphanPostListen extends Migration<Contract, Contract> {
  override readonly startContractJson = contract;
  override readonly endContractJson = contract;

  override get operations() {
    return [
      rawSql({
        id: 'voca.remove_orphan_post_listen',
        label: 'Remove the empty PostListen table left outside the contract',
        operationClass: 'destructive',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{
          description: 'Lock and verify PostListen is empty before dropping it',
          sql: `DO $remove_post_listen$
BEGIN
  IF to_regclass('public."postListen"') IS NULL THEN
    RETURN;
  END IF;

  PERFORM set_config('lock_timeout', '5s', true);
  PERFORM set_config('row_security', 'off', true);
  LOCK TABLE public."postListen" IN ACCESS EXCLUSIVE MODE;

  IF EXISTS (SELECT 1 FROM public."postListen") THEN
    RAISE EXCEPTION 'Refusing to drop public."postListen": table is not empty';
  END IF;

  DROP TABLE public."postListen" RESTRICT;
END;
$remove_post_listen$;`,
        }],
        postcheck: [{
          description: 'Verify PostListen is absent',
          sql: `SELECT to_regclass('public."postListen"') IS NULL AS ok`,
        }],
      }),
      // This data assertion makes the verified cleanup routable at the same storage hash.
      rawSql({
        id: 'voca.verify_post_listen_absent',
        label: 'Verify no listening analytics remain',
        operationClass: 'data',
        invariantId: 'voca:post-listen-absent',
        target: { id: 'postgres' },
        precheck: [],
        execute: [{
          description: 'Assert that the obsolete relation has been removed',
          sql: `DO $verify_post_listen$
BEGIN
  IF to_regclass('public."postListen"') IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected public."postListen" after cleanup';
  END IF;
END;
$verify_post_listen$;`,
        }],
        postcheck: [],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, RemoveOrphanPostListen);
