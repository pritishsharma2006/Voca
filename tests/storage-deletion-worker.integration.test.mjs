import "dotenv/config";

import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { Worker } from "bullmq";

// --------------------------------------------------
// Safety checks
// --------------------------------------------------

const databaseUrl = new URL(process.env.DATABASE_URL);
const redisUrl = new URL(process.env.REDIS_URL);

assert.equal(
    databaseUrl.pathname,
    "/voca_outbox_test",
    "Worker tests must use the isolated test database"
);

assert.ok(
    ["localhost", "127.0.0.1"].includes(redisUrl.hostname),
    "Integration tests require a local PostgreSQL instance"
);

assert.equal(
    redisUrl.port,
    "6380",
    "Worker tests must use the isolated Redis instance"
);

// --------------------------------------------------
// Imports
// --------------------------------------------------

const { pgPool } = await import(
    "../src/config/postgres.ts"
);

const {
    redisConnection,
    redisPublisherConnection
} = await import("../src/config/redis.ts");

const {
    storageDeletionQueue,
    STORAGE_DELETION_QUEUE
} = await import(
    "../src/queues/storage-deletion.queue.ts"
);

const {
    claimStorageJob,
    renewProcessingLease,
    markAsCompleted,
    markProcessingFailed,
    processStorageDeletionJob
} = await import(
    "../src/workers/storage-deletion.worker.ts"
);

// --------------------------------------------------
// Lifecycle
// --------------------------------------------------

before(async () => {
    await storageDeletionQueue.waitUntilReady();
    await redisPublisherConnection.ping();
});

beforeEach(async () => {
    await storageDeletionQueue.obliterate({
        force: true
    });

    await pgPool.query(`
        DELETE FROM public."storageDeletionJob"
    `);
});

after(async () => {
    try {
        await storageDeletionQueue.obliterate({
            force: true
        });

        await pgPool.query(`
            DELETE FROM public."storageDeletionJob"
        `);
    } finally {
        try {
            await storageDeletionQueue.close();
        } finally {
            redisConnection.disconnect();
            redisPublisherConnection.disconnect();
            await pgPool.end();
        }
    }
});

// --------------------------------------------------
// Helpers
// --------------------------------------------------

async function createJob(options = {}) {

    const {
        status = "DISPATCHED",
        storageProvider = "r2",
        storageKey = `audio/${randomUUID()}`,
        cloudinaryPublicId = null,
        attempts = 0,
        lockedBy = null,
        lockedOffset = null,
        lastError = null
    } = options;

    const result = await pgPool.query(
        `
        INSERT INTO public."storageDeletionJob" (
            "storageProvider",
            "storageKey",
            "cloudinaryPublicId",
            status,
            attempts,
            "lockedBy",
            "lockedAt",
            "lastError"
        )
        VALUES (
            $1, $2, $3, $4, $5, $6,
            CASE
                WHEN $7::integer IS NULL THEN NULL
                ELSE NOW() + ($7 * INTERVAL '1 second')
            END,
            $8
        )
        RETURNING *
        `,
        [
            storageProvider,
            storageKey,
            cloudinaryPublicId,
            status,
            attempts,
            lockedBy,
            lockedOffset,
            lastError
        ]
    );

    return result.rows[0];
}

async function getJob(id) {
    const result = await pgPool.query(
        `
        SELECT *
        FROM public."storageDeletionJob"
        WHERE id = $1
        `,
        [id]
    );

    return result.rows[0];
}

function fakeBullJob(
    outboxId,
    attemptsMade = 0,
    attempts = 8
) {
    return {
        data: { outboxId },
        attemptsMade,
        opts: { attempts }
    };
}

async function waitFor(
    predicate,
    timeoutMs = 10_000
) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
        if (await predicate()) {
            return;
        }

        await sleep(50);
    }

    throw new Error("Timed out waiting for condition");
}

// --------------------------------------------------
// Claiming tests
// --------------------------------------------------

test("claims a DISPATCHED job", async () => {
    const original = await createJob();

    const claimed = await claimStorageJob(original.id);

    assert.ok(claimed);
    assert.equal(claimed.id, original.id);
    assert.equal(claimed.attempts, 1);
    assert.ok(claimed.lockedBy);

    const stored = await getJob(original.id);

    assert.equal(stored.status, "PROCESSING");
    assert.ok(stored.lockedAt);
    assert.equal(stored.lockedBy, claimed.lockedBy);
});

test("claims a DISPATCHING job", async () => {
    const original = await createJob({
        status: "DISPATCHING",
        lockedBy: "dispatcher-token",
        lockedOffset: 0
    });

    const claimed = await claimStorageJob(original.id);

    assert.ok(claimed);
    assert.notEqual(
        claimed.lockedBy,
        "dispatcher-token"
    );

    const stored = await getJob(original.id);

    assert.equal(stored.status, "PROCESSING");
});

test("claims a PENDING job after ambiguous publication", async () => {
    const original = await createJob({
        status: "PENDING"
    });

    const claimed = await claimStorageJob(original.id);

    assert.ok(claimed);

    const stored = await getJob(original.id);

    assert.equal(stored.status, "PROCESSING");
});

test("concurrent claims allow only one owner", async () => {
    const original = await createJob();

    const results = await Promise.all([
        claimStorageJob(original.id),
        claimStorageJob(original.id),
        claimStorageJob(original.id)
    ]);

    const successful = results.filter(Boolean);

    assert.equal(successful.length, 1);

    const stored = await getJob(original.id);

    assert.equal(stored.attempts, 1);
    assert.equal(
        stored.lockedBy,
        successful[0].lockedBy
    );
});

test("does not claim a COMPLETED job", async () => {
    const original = await createJob({
        status: "COMPLETED"
    });

    assert.equal(
        await claimStorageJob(original.id),
        null
    );
});

test("does not claim a FAILED job", async () => {
    const original = await createJob({
        status: "FAILED"
    });

    assert.equal(
        await claimStorageJob(original.id),
        null
    );
});

// --------------------------------------------------
// Lease recovery tests
// --------------------------------------------------

test("does not reclaim an active processing lease", async () => {
    const original = await createJob({
        status: "PROCESSING",
        lockedBy: "active-worker",
        lockedOffset: -10,
        attempts: 1
    });

    assert.equal(
        await claimStorageJob(original.id),
        null
    );

    const stored = await getJob(original.id);

    assert.equal(stored.lockedBy, "active-worker");
    assert.equal(stored.attempts, 1);
});

test("reclaims an expired processing lease", async () => {
    const original = await createJob({
        status: "PROCESSING",
        lockedBy: "crashed-worker",
        lockedOffset: -180,
        attempts: 1
    });

    const claimed = await claimStorageJob(original.id);

    assert.ok(claimed);
    assert.notEqual(
        claimed.lockedBy,
        "crashed-worker"
    );

    assert.equal(claimed.attempts, 2);
});

test("current owner can renew its processing lease", async () => {
    const original = await createJob();

    const claimed = await claimStorageJob(original.id);

    assert.ok(claimed);

    await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET "lockedAt" = NOW() - INTERVAL '60 seconds'
        WHERE id = $1
        `,
        [original.id]
    );

    const previous = await getJob(original.id);

    assert.equal(
        await renewProcessingLease(claimed),
        true
    );

    const renewed = await getJob(original.id);

    assert.ok(
        new Date(renewed.lockedAt).getTime() >
        new Date(previous.lockedAt).getTime()
    );
});

test("stale owner cannot renew a processing lease", async () => {
    const original = await createJob();

    const claimed = await claimStorageJob(original.id);

    assert.ok(claimed);

    assert.equal(
        await renewProcessingLease({
            ...claimed,
            lockedBy: "stale-token"
        }),
        false
    );
});

// --------------------------------------------------
// Completion tests
// --------------------------------------------------

test("successful processing marks the job COMPLETED", async () => {
    const original = await createJob({
        lastError: "Previous temporary failure"
    });

    let deletionCalls = 0;

    await processStorageDeletionJob(
        fakeBullJob(original.id),
        {
            deleteStorageObject: async (job) => {
                deletionCalls++;

                assert.equal(job.id, original.id);
                assert.equal(
                    job.storageKey,
                    original.storageKey
                );
            }
        }
    );

    const stored = await getJob(original.id);

    assert.equal(deletionCalls, 1);
    assert.equal(stored.status, "COMPLETED");
    assert.equal(stored.attempts, 1);
    assert.ok(stored.completedAt);
    assert.equal(stored.lockedAt, null);
    assert.equal(stored.lockedBy, null);
    assert.equal(stored.lastError, null);
});

test("stale owner cannot mark a job COMPLETED", async () => {
    const original = await createJob();

    const claimed = await claimStorageJob(original.id);

    assert.ok(claimed);

    assert.equal(
        await markAsCompleted({
            ...claimed,
            lockedBy: "stale-token"
        }),
        false
    );

    const stored = await getJob(original.id);

    assert.equal(stored.status, "PROCESSING");
});

test("completed jobs are acknowledged without another deletion", async () => {
    const original = await createJob();

    let deletionCalls = 0;

    const dependencies = {
        deleteStorageObject: async () => {
            deletionCalls++;
        }
    };

    await processStorageDeletionJob(
        fakeBullJob(original.id),
        dependencies
    );

    await processStorageDeletionJob(
        fakeBullJob(original.id),
        dependencies
    );

    const stored = await getJob(original.id);

    assert.equal(deletionCalls, 1);
    assert.equal(stored.status, "COMPLETED");
    assert.equal(stored.attempts, 1);
});

// --------------------------------------------------
// Failure and retry tests
// --------------------------------------------------

test("retryable deletion failure returns job to DISPATCHED", async () => {
    const original = await createJob();

    await assert.rejects(
        processStorageDeletionJob(
            fakeBullJob(original.id),
            {
                deleteStorageObject: async () => {
                    throw new Error("Temporary storage failure");
                }
            }
        ),
        /Temporary storage failure/
    );

    const stored = await getJob(original.id);

    assert.equal(stored.status, "DISPATCHED");
    assert.equal(stored.attempts, 1);
    assert.equal(stored.lockedAt, null);
    assert.equal(stored.lockedBy, null);
    assert.equal(
        stored.lastError,
        "Temporary storage failure"
    );
});

test("final deletion failure marks job FAILED", async () => {
    const original = await createJob({
        attempts: 7
    });

    await assert.rejects(
        processStorageDeletionJob(
            fakeBullJob(original.id, 7, 8),
            {
                deleteStorageObject: async () => {
                    throw new Error("Permanent storage failure");
                }
            }
        ),
        /Permanent storage failure/
    );

    const stored = await getJob(original.id);

    assert.equal(stored.status, "FAILED");
    assert.equal(stored.attempts, 8);
    assert.equal(stored.lockedAt, null);
    assert.equal(stored.lockedBy, null);
    assert.equal(
        stored.lastError,
        "Permanent storage failure"
    );
});

test("successful retry completes a previously failed attempt", async () => {
    const original = await createJob();

    await assert.rejects(
        processStorageDeletionJob(
            fakeBullJob(original.id),
            {
                deleteStorageObject: async () => {
                    throw new Error("Temporary failure");
                }
            }
        ),
        /Temporary failure/
    );

    await processStorageDeletionJob(
        fakeBullJob(original.id, 1),
        {
            deleteStorageObject: async () => {}
        }
    );

    const stored = await getJob(original.id);

    assert.equal(stored.status, "COMPLETED");
    assert.equal(stored.attempts, 2);
    assert.equal(stored.lastError, null);
});

test("stale owner cannot record processing failure", async () => {
    const original = await createJob();

    const claimed = await claimStorageJob(original.id);

    assert.ok(claimed);

    assert.equal(
        await markProcessingFailed(
            {
                ...claimed,
                lockedBy: "stale-token"
            },
            new Error("Stale failure"),
            true
        ),
        false
    );

    const stored = await getJob(original.id);

    assert.equal(stored.status, "PROCESSING");
    assert.equal(stored.lastError, null);
});

test("processing error messages are limited to 1000 characters", async () => {
    const original = await createJob();

    const claimed = await claimStorageJob(original.id);

    assert.ok(claimed);

    await markProcessingFailed(
        claimed,
        new Error("x".repeat(2000)),
        false
    );

    const stored = await getJob(original.id);

    assert.equal(stored.lastError.length, 1000);
});

// --------------------------------------------------
// Ownership and crash recovery
// --------------------------------------------------

test("recovered job rejects completion by its previous owner", async () => {
    const original = await createJob();

    const oldClaim = await claimStorageJob(original.id);

    assert.ok(oldClaim);

    await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET "lockedAt" = NOW() - INTERVAL '180 seconds'
        WHERE id = $1
        `,
        [original.id]
    );

    const newClaim = await claimStorageJob(original.id);

    assert.ok(newClaim);

    assert.notEqual(
        oldClaim.lockedBy,
        newClaim.lockedBy
    );

    assert.equal(
        await markAsCompleted(oldClaim),
        false
    );

    assert.equal(
        await markAsCompleted(newClaim),
        true
    );

    const stored = await getJob(original.id);

    assert.equal(stored.status, "COMPLETED");
    assert.equal(stored.attempts, 2);
});

test("processor recovers an expired processing job", async () => {
    const original = await createJob({
        status: "PROCESSING",
        lockedBy: "crashed-worker",
        lockedOffset: -180,
        attempts: 1
    });

    await processStorageDeletionJob(
        fakeBullJob(original.id, 1),
        {
            deleteStorageObject: async () => {}
        }
    );

    const stored = await getJob(original.id);

    assert.equal(stored.status, "COMPLETED");
    assert.equal(stored.attempts, 2);
});

test("processor does not acknowledge an actively owned job", async () => {
    const original = await createJob({
        status: "PROCESSING",
        lockedBy: "active-worker",
        lockedOffset: 0,
        attempts: 1
    });

    let deletionCalls = 0;

    await assert.rejects(
        processStorageDeletionJob(
            fakeBullJob(original.id),
            {
                deleteStorageObject: async () => {
                    deletionCalls++;
                }
            }
        ),
        /Unable to claim/
    );

    assert.equal(deletionCalls, 0);

    const stored = await getJob(original.id);

    assert.equal(stored.status, "PROCESSING");
    assert.equal(stored.lockedBy, "active-worker");
});

// --------------------------------------------------
// Input validation
// --------------------------------------------------

test("rejects invalid outbox IDs", async () => {
    const invalidIds = [
        0,
        -1,
        1.5,
        "123",
        null,
        undefined,
        NaN
    ];

    for (const id of invalidIds) {
        await assert.rejects(
            processStorageDeletionJob(
                fakeBullJob(id),
                {
                    deleteStorageObject: async () => {
                        assert.fail("Deletion must not run");
                    }
                }
            ),
            /Invalid outbox ID/
        );
    }
});

test("rejects nonexistent outbox records", async () => {
    await assert.rejects(
        processStorageDeletionJob(
            fakeBullJob(2147483647),
            {
                deleteStorageObject: async () => {
                    assert.fail("Deletion must not run");
                }
            }
        ),
        /Unable to claim/
    );
});

// --------------------------------------------------
// Real BullMQ integration
// --------------------------------------------------

test("BullMQ consumes and completes a storage deletion job", async () => {
    const original = await createJob();

    let deletionCalls = 0;

    const worker = new Worker(
        STORAGE_DELETION_QUEUE,
        (job) => processStorageDeletionJob(job, {
            deleteStorageObject: async () => {
                deletionCalls++;
            }
        }),
        {
            connection: redisConnection,
            concurrency: 1
        }
    );

    worker.on("error", console.error);

    try {
        await worker.waitUntilReady();

        const queued = await storageDeletionQueue.add(
            "delete-audio",
            { outboxId: original.id },
            {
                jobId: `storage-deletion-${original.id}`
            }
        );

        await waitFor(async () => {
            return (await queued.getState()) === "completed";
        });

        const stored = await getJob(original.id);

        assert.equal(deletionCalls, 1);
        assert.equal(stored.status, "COMPLETED");
        assert.equal(stored.attempts, 1);

    } finally {
        await worker.close();
    }
});

test("BullMQ retries a temporary failure and completes the job", async () => {
    const original = await createJob();

    let deletionCalls = 0;

    const worker = new Worker(
        STORAGE_DELETION_QUEUE,
        (job) => processStorageDeletionJob(job, {
            deleteStorageObject: async () => {
                deletionCalls++;

                if (deletionCalls === 1) {
                    throw new Error("Temporary failure");
                }
            }
        }),
        {
            connection: redisConnection,
            concurrency: 1
        }
    );

    worker.on("error", console.error);

    try {
        await worker.waitUntilReady();

        const queued = await storageDeletionQueue.add(
            "delete-audio",
            { outboxId: original.id },
            {
                jobId: `storage-deletion-${original.id}`,
                attempts: 3,
                backoff: {
                    type: "fixed",
                    delay: 100
                }
            }
        );

        await waitFor(async () => {
            return (await queued.getState()) === "completed";
        });

        const stored = await getJob(original.id);

        assert.equal(deletionCalls, 2);
        assert.equal(stored.status, "COMPLETED");
        assert.equal(stored.attempts, 2);
        assert.equal(stored.lastError, null);

    } finally {
        await worker.close();
    }
});

test("BullMQ exhausts retries and marks the outbox job FAILED", async () => {
    const original = await createJob();

    let deletionCalls = 0;

    const worker = new Worker(
        STORAGE_DELETION_QUEUE,
        (job) => processStorageDeletionJob(job, {
            deleteStorageObject: async () => {
                deletionCalls++;

                throw new Error("Permanent failure");
            }
        }),
        {
            connection: redisConnection,
            concurrency: 1
        }
    );

    worker.on("error", console.error);

    try {
        await worker.waitUntilReady();

        const queued = await storageDeletionQueue.add(
            "delete-audio",
            { outboxId: original.id },
            {
                jobId: `storage-deletion-${original.id}`,
                attempts: 3,
                backoff: {
                    type: "fixed",
                    delay: 100
                }
            }
        );

        await waitFor(async () => {
            return (await queued.getState()) === "failed";
        });

        const stored = await getJob(original.id);

        assert.equal(deletionCalls, 3);
        assert.equal(stored.status, "FAILED");
        assert.equal(stored.attempts, 3);
        assert.equal(stored.lastError, "Permanent failure");
        assert.equal(stored.lockedBy, null);
        assert.equal(stored.lockedAt, null);

    } finally {
        await worker.close();
    }
});