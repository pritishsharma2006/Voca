import "dotenv/config";
import assert from "node:assert/strict";
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import { setTimeout as sleep } from "node:timers/promises";

// Ensure we are using the isolated test environment.
const databaseUrl = new URL(process.env.DATABASE_URL);
const redisUrl = new URL(process.env.REDIS_URL);

assert.equal(databaseUrl.pathname, "/voca_outbox_test");

assert.ok(
    ["localhost", "127.0.0.1"].includes(databaseUrl.hostname)
);

assert.ok(
    ["localhost", "127.0.0.1"].includes(redisUrl.hostname)
);

assert.equal(redisUrl.port, "6380");

const { pgPool } = await import(
    "../../src/config/postgres.ts"
);

const { r2, R2_BUCKET_NAME } = await import(
    "../../src/config/r2.ts"
);

const { audioStorage } = await import(
    "../../src/services/audio-storage-instance.ts"
);

let storageKey;
let outboxId;

async function objectExists(key) {

    try {

        await r2.send(
            new HeadObjectCommand({
                Bucket: R2_BUCKET_NAME,
                Key: key
            })
        );

        return true;

    } catch (error) {

        if (error.$metadata?.httpStatusCode === 404) {
            return false;
        }

        throw error;
    }
}

async function main() {

    console.log("Uploading disposable R2 object...");

    const uploaded = await audioStorage.uploadAudio({
        body: Buffer.from("Voca storage deletion runtime test"),
        contentType: "application/octet-stream"
    });

    storageKey = uploaded.key;

    console.log(`Uploaded object: ${storageKey}`);

    assert.equal(await objectExists(storageKey), true);

    console.log("Verified: object exists in R2");

    const result = await pgPool.query(
        `
        INSERT INTO public."storageDeletionJob"
        (
            "storageProvider",
            "storageKey",
            status
        )
        VALUES ('r2', $1, 'PENDING')
        RETURNING id
        `,
        [storageKey]
    );

    outboxId = result.rows[0].id;

    console.log(`Created outbox record: ${outboxId}`);
    console.log("Waiting for dispatcher and worker...");

    const deadline = Date.now() + 120_000;

    let previousStatus;

    while (Date.now() < deadline) {

        const result = await pgPool.query(
            `
            SELECT *
            FROM public."storageDeletionJob"
            WHERE id = $1
            `,
            [outboxId]
        );

        const job = result.rows[0];

        assert.ok(job, "Outbox record disappeared");

        if (job.status !== previousStatus) {

            console.log(`Outbox status: ${job.status}`);

            previousStatus = job.status;
        }

        if (job.status === "FAILED") {
            throw new Error(
                `Deletion failed: ${job.lastError}`
            );
        }

        if (job.status === "COMPLETED") {

            assert.equal(job.attempts, 1);
            assert.equal(job.lockedAt, null);
            assert.equal(job.lockedBy, null);
            assert.equal(job.lastError, null);
            assert.ok(job.completedAt);

            assert.equal(
                await objectExists(storageKey),
                false,
                "Object still exists in R2"
            );

            console.log("Verified: PostgreSQL record completed");
            console.log("Verified: R2 object no longer exists");
            console.log("REAL R2 DELETION TEST PASSED");

            return;
        }

        await sleep(1000);
    }

    throw new Error("Timed out waiting for storage deletion");
}

try {

    await main();

} catch (error) {

    console.error("Runtime test failed:", error);

    console.error({
        storageKey,
        outboxId
    });

    process.exitCode = 1;

} finally {

    r2.destroy();

    await pgPool.end();
}