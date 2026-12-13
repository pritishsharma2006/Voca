# Voca V1 database deployment

The `v1` release ref points to the Phase 12 contract and requires `voca:post-listen-absent`. The Phase 12 migration adds the Follow index on (`followingId`, `id`) and the Post index on (`status`, `visibility`, `createdAt`).

For application startup, R2 configuration, backups, and service operations, see the [Deployment Guide](DEPLOYMENT.md).

## Initialize the isolated release database

From the root of a Voca checkout, with Node.js 22.18+ and Docker Compose available, run:

```sh
node scripts/init-release-db.mjs
```

The script creates ignored `.env.release` from `.env.release.example` when needed. It fills blank PostgreSQL and JWT values with independent 32-byte random hexadecimal secrets and preserves existing nonempty values. The database password must be hexadecimal because the Compose file embeds it in the database URL. Cloud storage settings are unnecessary for initialization.

The script validates the `voca-release` project, builds the one-shot `release-migration` image from the lockfile, and starts only PostgreSQL and Redis. It verifies the Compose labels, dedicated bridge and data volumes, and absence of host port bindings for the two data services. It does not start the API, dispatcher or worker.

A disposable migration container joins `voca-release_voca-network`. It receives only the PostgreSQL password on stdin and is removed when finished. The migration image has its own Prisma CLI. The application image uses a clean production dependency stage without Prisma CLI or TypeScript. The tracked `prisma.release-bootstrap.config.ts` contains no credentials and selects the pre-index snapshot. No local temporary Prisma config is required.

The container runs these Prisma Next commands against `postgres:5432/voca` on the release network. The bootstrap commands run only on an empty database, and the apply command runs only after validating the exact pending path.

```sh
prisma migration check
prisma db init --config prisma.release-bootstrap.config.ts --db "$DATABASE_URL" --dry-run
prisma db init --config prisma.release-bootstrap.config.ts --db "$DATABASE_URL" --yes
prisma db verify --strict --config prisma.release-bootstrap.config.ts
prisma db migrate --show --from '@db' --to v1
prisma db migrate --to v1 --yes
prisma db verify --strict
prisma migration status --to v1
prisma db migrate --show --from '@db' --to v1
```

Expect 14 public tables, 43 indexes, both Phase 12 composite indexes, no `postListen`, the required `voca:post-listen-absent` invariant, and no pending migrations. With the release API, dispatcher, and worker stopped, rerun the same host command to verify an existing V1 release database. The initializer refuses to operate while those processes are active. It reuses the containers and volumes, skips bootstrap and apply, and preserves the secrets and database records. A valid pre-index database can resume through the reviewed path. An unknown marker, unexpected schema, or missing invariant at the target hash stops the procedure.

The initializer leaves release PostgreSQL and Redis running. The ignored `.env.release.init.lock` prevents concurrent host runs. If the host process is forcibly terminated, check that no initializer is running before removing a stale lock file. Keep the release password consistent with the existing PostgreSQL volume.

## Fresh host-run development database

This procedure is for an empty host-run development database. The Docker release uses the initializer above. From the repository root, set `DATABASE_URL` in your current shell to the intended development connection and confirm the target is empty. Use the tracked bootstrap config to sign the pre-index snapshot, then target the normal `v1` release.

```sh
npx prisma db init --config prisma.release-bootstrap.config.ts --db "$DATABASE_URL" --dry-run
npx prisma db init --config prisma.release-bootstrap.config.ts --db "$DATABASE_URL"
npx prisma db migrate --show --from '@db' --to v1
```

In PowerShell, pass `"$env:DATABASE_URL"` to `--db`. The expected fresh preview lists the `20261208T1148_remove_orphan_post_listen` and `20261213T0855_add_feed_and_follow_indexes` migrations in that order. If the preview matches, use the apply and verification commands below with the same target.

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

## Fresh database limitations

Prisma Next 8.0.0-rc.11 can initialize the Phase 12 schema directly, but `db init` at that hash does not run the historical cleanup or record its invariant. V1 status and preview then return `MIGRATION.NO_INVARIANT_PATH` because the corrective edge starts at the pre-index hash. Use the pre-index bootstrap in the isolated release procedure above for a fresh database that must satisfy `v1`.

Full historical replay from empty remains blocked at `20261103T1141_add_r2_audio_storage`. Its precheck expects `audio.cloudinaryPublicId`, which earlier recorded operations did not create. The snapshot bootstrap avoids that replay while letting Prisma execute and record the cleanup and Phase 12 migrations normally.
