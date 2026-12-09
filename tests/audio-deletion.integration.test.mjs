
import "dotenv/config";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { pgPool } from "../src/config/postgres.ts";
import { enqueueAudioDeletion } from "../src/data/audio.ts";

// Safety check
const databaseUrl = process.env.DATABASE_URL;

if (
    !databaseUrl ||
    new URL(databaseUrl).pathname !== "/voca_outbox_test"
) {
    throw new Error(
        "Integration tests must run against voca_outbox_test"
    );
}

after(async () => {
    await pgPool.end();
});

test("audio deletion rolls back when DELETE fails", async () => {
    const uniqueId = randomUUID();
    const storageKey = `audio/${uniqueId}`;

    let userId;
    let audioId;
    let functionCreated = false;
    let triggerCreated = false;

    try {
        // 1. Create temporary user
        const userResult = await pgPool.query(
        `INSERT INTO public."user"
         (username, email, password, "updatedAt")
         VALUES ($1, $2, $3, NOW())
         RETURNING id`,
        [
            `test-${uniqueId}`,
            `${uniqueId}@example.com`,
            "test-password"
        ]
    );

        userId = userResult.rows[0].id;

        // 2. Create temporary audio
        const audioResult = await pgPool.query(
            `INSERT INTO public."audio"
             ("storageProvider", "storageKey", length, "userId")
             VALUES ($1, $2, $3, $4)
             RETURNING id`,
            ["r2", storageKey, 20, userId]
        );

        audioId = audioResult.rows[0].id;

        // 3. Create failure function
        await pgPool.query(`
            CREATE FUNCTION public.force_audio_delete_failure()
            RETURNS trigger
            LANGUAGE plpgsql
            AS $$
            BEGIN
                RAISE EXCEPTION 'Forced audio deletion failure';
            END;
            $$;
        `);

        functionCreated = true;

        // 4. Create failure trigger
        await pgPool.query(`
            CREATE TRIGGER test_audio_delete_failure
            BEFORE DELETE ON public."audio"
            FOR EACH ROW
            WHEN (OLD.id = ${Number(audioId)})
            EXECUTE FUNCTION public.force_audio_delete_failure();
        `);

        triggerCreated = true;

        // 5. Attempt audio deletion
        await assert.rejects(
            () => enqueueAudioDeletion(audioId, userId),
            /Forced audio deletion failure/
        );

        // 6. Verify audio still exists
        const audioCheck = await pgPool.query(
            `SELECT id FROM public."audio"
             WHERE id = $1`,
            [audioId]
        );

        assert.equal(
            audioCheck.rowCount,
            1,
            "Audio must remain after rollback"
        );

        // 7. Verify outbox insertion was rolled back
        const outboxCheck = await pgPool.query(
            `SELECT id FROM public."storageDeletionJob"
             WHERE "storageKey" = $1`,
            [storageKey]
        );

        assert.equal(
            outboxCheck.rowCount,
            0,
            "Outbox record must not exist after rollback"
        );

    } finally {
        // 8. Remove trigger
        if (triggerCreated) {
            await pgPool.query(`
                DROP TRIGGER IF EXISTS test_audio_delete_failure
                ON public."audio";
            `);
        }

        // 9. Remove failure function
        if (functionCreated) {
            await pgPool.query(`
                DROP FUNCTION IF EXISTS
                public.force_audio_delete_failure();
            `);
        }

        // 10. Clean up outbox records
        await pgPool.query(
            `DELETE FROM public."storageDeletionJob"
             WHERE "storageKey" = $1`,
            [storageKey]
        );

        // 11. Clean up audio
        if (audioId !== undefined) {
            await pgPool.query(
                `DELETE FROM public."audio" WHERE id = $1`,
                [audioId]
            );
        }

        // 12. Clean up user
        if (userId !== undefined) {
            await pgPool.query(
                `DELETE FROM public."user" WHERE id = $1`,
                [userId]
            );
        }
    }
});



async function withAudioFixture(options, run) {
    const uniqueId = randomUUID();

    const provider = options.provider ?? "r2";

    const storageKey = options.invalidReference
        ? null
        : `audio/${uniqueId}`;

    const publicId =
        provider === "cloudinary" && !options.invalidReference
            ? `test-${uniqueId}`
            : null;

    let userId;
    let audioId;

    try {
        const user = await pgPool.query(
            `INSERT INTO public."user"
             (username, email, password, "updatedAt")
             VALUES ($1, $2, $3, NOW())
             RETURNING id`,
            [
                `test-${uniqueId}`,
                `${uniqueId}@example.com`,
                "test-password"
            ]
        );

        userId = user.rows[0].id;

        const audio = await pgPool.query(
            `INSERT INTO public."audio"
             ("storageProvider", "storageKey",
              "cloudinaryPublicId", length, "userId")
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id`,
            [provider, storageKey, publicId, 20, userId]
        );

        audioId = audio.rows[0].id;

        await run({ userId, audioId, storageKey });

    } finally {
        if (audioId !== undefined) {
            await pgPool.query(
                `DELETE FROM public."post"
                 WHERE "audioId" = $1`,
                [audioId]
            );

            await pgPool.query(
                `DELETE FROM public."audio"
                 WHERE id = $1`,
                [audioId]
            );
        }

        await pgPool.query(
            `DELETE FROM public."storageDeletionJob"
             WHERE "storageKey" = $1
             OR "cloudinaryPublicId" = $2`,
            [storageKey, publicId]
        );

        if (userId !== undefined) {
            await pgPool.query(
                `DELETE FROM public."user" WHERE id = $1`,
                [userId]
            );
        }
    }
}

async function getOutboxCount() {
    const result = await pgPool.query(
        `SELECT COUNT(*) FROM public."storageDeletionJob"`
    );

    return Number(result.rows[0].count);
}

async function assertAudioExists(audioId) {
    const result = await pgPool.query(
        `SELECT id FROM public."audio" WHERE id = $1`,
        [audioId]
    );

    assert.equal(result.rowCount, 1);
}

// Test 2: Nonexistent audio
test("rejects deletion of nonexistent audio", async () => {
    const before = await getOutboxCount();

    const result = await enqueueAudioDeletion(-1, -1);

    assert.equal(result.status, "NOT_FOUND");
    assert.equal(await getOutboxCount(), before);
});

// Test 3: Incorrect owner
test("rejects deletion by another user", async () => {
    await withAudioFixture({}, async ({ audioId }) => {
        const before = await getOutboxCount();

        const result = await enqueueAudioDeletion(audioId, -1);

        assert.equal(result.status, "NOT_FOUND");
        await assertAudioExists(audioId);
        assert.equal(await getOutboxCount(), before);
    });
});

// Test 4: Audio attached to post
test("rejects deletion of attached audio", async () => {
    await withAudioFixture({}, async ({ audioId, userId }) => {
        await pgPool.query(
            `INSERT INTO public."post"
             ("audioId", "userId", status, visibility, "updatedAt")
             VALUES ($1, $2, $3, $4, NOW())`,
            [audioId, userId, "published", "public"]
        );

        const before = await getOutboxCount();

        const result = await enqueueAudioDeletion(audioId, userId);

        assert.equal(result.status, "ATTACHED");
        await assertAudioExists(audioId);
        assert.equal(await getOutboxCount(), before);
    });
});

// Test 5: Invalid R2 reference
test("rejects audio with missing R2 storage key", async () => {
    await withAudioFixture(
        { provider: "r2", invalidReference: true },
        async ({ audioId, userId }) => {
            const before = await getOutboxCount();

            const result = await enqueueAudioDeletion(audioId, userId);

            assert.equal(result.status, "INVALID_STORAGE_REFERENCE");
            await assertAudioExists(audioId);
            assert.equal(await getOutboxCount(), before);
        }
    );
});

// Test 6: Invalid Cloudinary reference
test("rejects audio with missing Cloudinary public ID", async () => {
    await withAudioFixture(
        { provider: "cloudinary", invalidReference: true },
        async ({ audioId, userId }) => {
            const before = await getOutboxCount();

            const result = await enqueueAudioDeletion(audioId, userId);

            assert.equal(result.status, "INVALID_STORAGE_REFERENCE");
            await assertAudioExists(audioId);
            assert.equal(await getOutboxCount(), before);
        }
    );
});

// Test 7: Concurrent deletion with lock contention
test("concurrent deletion creates exactly one outbox record", async () => {
    await withAudioFixture(
        {},
        async ({ audioId, userId, storageKey }) => {
            const client = await pgPool.connect();

            let requests = [];
            let results;

            try {
                await client.query("BEGIN");

                await client.query(
                    `SELECT id FROM public."audio"
                     WHERE id = $1 FOR UPDATE`,
                    [audioId]
                );

                requests = [
                    enqueueAudioDeletion(audioId, userId),
                    enqueueAudioDeletion(audioId, userId)
                ];

                // Attach rejection handlers immediately.
                const settled = Promise.allSettled(requests);

                // Verify that both requests are waiting for locks.
                let blocked = false;
                const deadline = Date.now() + 5000;

                while (Date.now() < deadline) {
                    await client.query("SELECT pg_stat_clear_snapshot()");

                    const activity = await client.query(
                        `SELECT COUNT(*)
                         FROM pg_stat_activity
                         WHERE datname = current_database()
                         AND wait_event_type = 'Lock'
                         AND query LIKE '%FOR UPDATE%'
                         AND pid <> pg_backend_pid()`
                    );

                    if (Number(activity.rows[0].count) >= 2) {
                        blocked = true;
                        break;
                    }

                    await new Promise(resolve =>
                        setTimeout(resolve, 50)
                    );
                }

                assert.ok(blocked, "Expected both requests to wait");

                await client.query("COMMIT");

                results = await settled;

            } finally {
                try {
                    await client.query("ROLLBACK");
                } finally {
                    client.release();
                    await Promise.allSettled(requests);
                }
            }

            for (const result of results) {
                assert.equal(result.status, "fulfilled");
            }

            const statuses = results
                .map(result => result.value.status)
                .sort();

            assert.deepEqual(statuses, ["NOT_FOUND", "QUEUED"]);

            const outbox = await pgPool.query(
                `SELECT id FROM public."storageDeletionJob"
                 WHERE "storageKey" = $1`,
                [storageKey]
            );

            assert.equal(outbox.rowCount, 1);

            const audio = await pgPool.query(
                `SELECT id FROM public."audio" WHERE id = $1`,
                [audioId]
            );

            assert.equal(audio.rowCount, 0);
        }
    );
});
