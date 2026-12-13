# Voca V1 database deployment

The `v1` release ref points to the Phase 12 contract and requires `voca:post-listen-absent`. The Phase 12 migration adds the Follow index on (`followingId`, `id`) and the Post index on (`status`, `visibility`, `createdAt`).

## Existing databases at the pre-index V1 contract

Point `DATABASE_URL` at the intended database, then preview the release.

```sh
npx prisma db migrate --show --from '@db' --to v1
```

- When the invariant is already recorded, the preview should select only `20261213T0855_add_feed_and_follow_indexes`.
- When the invariant is missing and `public."postListen"` is absent, the expected order is `20261208T1148_remove_orphan_post_listen` followed by the index migration. Confirm absence with `SELECT to_regclass('public."postListen"') IS NULL;` before applying. The old cleanup returns before taking a lock or executing its drop, verifies absence, and lets Prisma record the invariant. If the table exists or the preview differs, stop and investigate.

After reviewing the preview, apply and verify the release.

```sh
npx prisma db migrate --to v1
npx prisma migration status --to v1
npx prisma db verify --strict
npx prisma db migrate --show --from '@db' --to v1
```

Expect an up-to-date V1 status, no missing-invariant diagnostic, and an empty final preview. Keep the invariant on subsequent release refs so Prisma continues to enforce it.

## Fresh databases that must satisfy the V1 release ref

Prisma Next 8.0.0-rc.11 can initialize the Phase 12 schema directly, but `db init` at that hash does not run the historical cleanup or record its invariant. V1 status and preview then return `MIGRATION.NO_INVARIANT_PATH` because the corrective edge starts at the pre-index hash.

For a **new, empty database**, initialize from the recorded pre-index snapshot first, then apply the V1 release through the normal configuration. This sequence was verified on disposable PostgreSQL 17. In a deployment checkout, create a temporary root-level `prisma.v1-bootstrap.config.ts` using the same database connection and source contract as `prisma.config.ts`. Set `output` in the PostgreSQL ORM config to the existing snapshot directory.

```ts
import 'dotenv/config';
import { definePrismaConfig } from '@prisma/cli-engine';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    output: './migrations/snapshots/a6ad4a907408e00bd18314699c16dad9d76f52bc255a908546ad7fcec9815f62',
    db: { connection: process.env.DATABASE_URL! },
  }),
});
```

With the empty database selected, run:

```sh
npx prisma db init --config prisma.v1-bootstrap.config.ts
npx prisma db migrate --show --from '@db' --to v1
```

The bootstrap should sign the pre-index hash, with 14 public tables, 41 indexes, and no `postListen`. The preview should select the cleanup followed by the Phase 12 migration. Apply and verify using the commands above with the normal configuration. The resulting schema should have 14 public tables, 43 indexes, the Phase 12 storage hash, and the V1 invariant.

Full historical replay from empty remains blocked at `20261103T1141_add_r2_audio_storage`. Its precheck expects `audio.cloudinaryPublicId`, which earlier recorded operations did not create. The snapshot bootstrap avoids that replay while letting Prisma execute and record the cleanup and Phase 12 migrations normally.
