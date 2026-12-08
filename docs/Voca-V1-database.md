# Voca V1 database deployment

For a new, empty database, run `npx prisma db init` with the intended Voca `DATABASE_URL`. Prisma builds the schema from the current contract, which includes `StorageDeletionJob` and excludes `PostListen`.

For an existing Voca database at the V1 contract, select the V1 release ref explicitly.

```sh
npx prisma db migrate --show --to v1
npx prisma db migrate --to v1
npx prisma migration status --to v1
npx prisma db verify
```

The `v1` ref requires the `voca:post-listen-absent` invariant. Targeting only the storage hash, the migration directory, or the default target can skip the same-hash correction. Carry the invariant forward when defining subsequent release targets.

The correction takes an exclusive lock before checking that `public."postListen"` is empty. A nonempty table, a lock timeout, or a dependency that prevents a restricted drop stops the migration. If the table is absent, the migration verifies that state and records the invariant.

Historical replay from empty currently fails at `20261103T1141_add_r2_audio_storage` because its precheck expects an `audio.cloudinaryPublicId` column that earlier recorded operations did not create. Use the contract bootstrap above for a fresh database. Repairing historical replay is a separate migration-history issue.
