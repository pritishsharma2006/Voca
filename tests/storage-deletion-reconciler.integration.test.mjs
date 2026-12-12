import "dotenv/config";

import {
    test,
    before,
    beforeEach,
    after
} from "node:test";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Worker } from "bullmq";
import { setTimeout as sleep } from "node:timers/promises";

// --------------------------------------------------
// Safety checks
// --------------------------------------------------

const databaseUrl = new URL(process.env.DATABASE_URL);
const redisUrl = new URL(process.env.REDIS_URL);

assert.equal(databaseUrl.pathname, "/voca_outbox_test");

assert.ok(
    ["localhost", "127.0.0.1"].includes(redisUrl.hostname),
    "Integration tests require a local PostgreSQL instance"
);

assert.equal(redisUrl.port, "6380");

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
    STORAGE_DELETION_MAX_ATTEMPTS,
    RECONCILIATION_BATCH_SIZE
} = await import(
    "../src/config/storage-deletion.ts"
);

const {
    getReconciliationCandidates,
    resetForDispatch,
    markReconciliationFailed,
    reconcileStorageJob,
    reconcileStorageDeletionJobs
} = await import(
    "../src/reconcilers/storage-deletion.reconciler.ts"
);

const {
    dispatchBatch
} = await import(
    "../src/dispatchers/storage-deletion.dispatcher.ts"
);

const {
    claimStorageJob,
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

    // Reset reconciliation pagination.
    await getReconciliationCandidates();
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
        attempts = 0,
        lockedBy = null,
        lockedOffset = null
    } = options;

    const result = await pgPool.query(
        `
        INSERT INTO public."storageDeletionJob" (
            "storageProvider",
            "storageKey",
            status,
            attempts,
            "lockedBy",
            "lockedAt"
        )
        VALUES (
            'r2', $1, $2, $3, $4,
            CASE
                WHEN $5::integer IS NULL THEN NULL
                ELSE NOW() + ($5 * INTERVAL '1 second')
            END
        )
        RETURNING *
        `,
        [
            `audio/${randomUUID()}`,
            status,
            attempts,
            lockedBy,
            lockedOffset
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

async function enqueue(id, options = {}) {
    return storageDeletionQueue.add(
        "delete-audio",
        { outboxId: id },
        {
            jobId: `storage-deletion-${id}`,
            ...options
        }
    );
}

async function waitFor(predicate, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
        if (await predicate()) {
            return;
        }

        await sleep(50);
    }

    throw new Error("Timed out waiting for condition");
}

async function createTerminalQueueJob(id, shouldFail) {

    const worker = new Worker(
        STORAGE_DELETION_QUEUE,
        async () => {
            if (shouldFail) {
                throw new Error("Simulated failure");
            }
        },
        {
            connection: redisConnection,
            concurrency: 1
        }
    );

    worker.on("error", console.error);

    try {
        await worker.waitUntilReady();

        const queued = await enqueue(id, {
            attempts: 1,
            removeOnComplete: false,
            removeOnFail: false
        });

        const expectedState =
            shouldFail ? "failed" : "completed";

        await waitFor(async () => {
            return (
                await queued.getState()
            ) === expectedState;
        });

        return queued;

    } finally {
        await worker.close();
    }
}

// --------------------------------------------------
// Candidate selection
// --------------------------------------------------

test("selects DISPATCHED records", async () => {
    const job = await createJob();

    const candidates =
        await getReconciliationCandidates();

    assert.ok(
        candidates.some(candidate => candidate.id === job.id)
    );
});

test("excludes ordinary PENDING records", async () => {
    await createJob({
        status: "PENDING"
    });

    const candidates =
        await getReconciliationCandidates();

    assert.equal(candidates.length, 0);
});

test("excludes terminal PostgreSQL records", async () => {
    await createJob({ status: "COMPLETED" });
    await createJob({ status: "FAILED" });

    const candidates =
        await getReconciliationCandidates();

    assert.equal(candidates.length, 0);
});

test("excludes active processing leases", async () => {
    await createJob({
        status: "PROCESSING",
        lockedBy: "active-worker",
        lockedOffset: -10,
        attempts: 1
    });

    const candidates =
        await getReconciliationCandidates();

    assert.equal(candidates.length, 0);
});

test("selects expired processing leases", async () => {
    const job = await createJob({
        status: "PROCESSING",
        lockedBy: "crashed-worker",
        lockedOffset: -180,
        attempts: 1
    });

    const candidates =
        await getReconciliationCandidates();

    assert.ok(
        candidates.some(candidate => candidate.id === job.id)
    );
});

test("selects exhausted PENDING records", async () => {
    const job = await createJob({
        status: "PENDING",
        attempts: STORAGE_DELETION_MAX_ATTEMPTS
    });

    const candidates =
        await getReconciliationCandidates();

    assert.ok(
        candidates.some(candidate => candidate.id === job.id)
    );
});

test("pagination reaches records beyond the first batch", async () => {

    for (
        let i = 0;
        i < RECONCILIATION_BATCH_SIZE + 5;
        i++
    ) {
        await createJob();
    }

    const first =
        await getReconciliationCandidates();

    const second =
        await getReconciliationCandidates();

    assert.equal(
        first.length,
        RECONCILIATION_BATCH_SIZE
    );

    assert.equal(second.length, 5);

    const firstIds = new Set(
        first.map(candidate => candidate.id)
    );

    assert.ok(
        second.every(candidate => !firstIds.has(candidate.id))
    );
});

// --------------------------------------------------
// Missing Redis jobs
// --------------------------------------------------

test("recovers a DISPATCHED record missing from Redis", async () => {
    const job = await createJob({
        attempts: 2
    });

    assert.equal(
        await reconcileStorageDeletionJobs(),
        1
    );

    const stored = await getJob(job.id);

    assert.equal(stored.status, "PENDING");
    assert.equal(stored.attempts, 2);
    assert.equal(stored.lockedBy, null);
    assert.equal(stored.lockedAt, null);

    assert.match(
        stored.lastError,
        /missing Redis job/
    );
});

test("recovers expired processing with a missing Redis job", async () => {
    const job = await createJob({
        status: "PROCESSING",
        attempts: 2,
        lockedBy: "crashed-worker",
        lockedOffset: -180
    });

    await reconcileStorageDeletionJobs();

    const stored = await getJob(job.id);

    assert.equal(stored.status, "PENDING");
    assert.equal(stored.attempts, 2);
    assert.equal(stored.lockedBy, null);
    assert.equal(stored.lockedAt, null);
});

test("recovers PROCESSING records with a missing lease timestamp", async () => {
    const job = await createJob({
        status: "PROCESSING",
        lockedBy: "invalid-lease",
        lockedOffset: null,
        attempts: 1
    });

    await reconcileStorageDeletionJobs();

    const stored = await getJob(job.id);

    assert.equal(stored.status, "PENDING");
    assert.equal(stored.lockedBy, null);
});

// --------------------------------------------------
// Existing Redis jobs
// --------------------------------------------------

test("does not interfere with waiting BullMQ jobs", async () => {
    const job = await createJob();

    const queued = await enqueue(job.id);

    assert.equal(
        await reconcileStorageDeletionJobs(),
        0
    );

    assert.equal(
        (await getJob(job.id)).status,
        "DISPATCHED"
    );

    assert.equal(await queued.getState(), "waiting");
});

test("does not interfere with delayed BullMQ jobs", async () => {
    const job = await createJob();

    const queued = await enqueue(job.id, {
        delay: 60000
    });

    assert.equal(
        await reconcileStorageDeletionJobs(),
        0
    );

    assert.equal(
        (await getJob(job.id)).status,
        "DISPATCHED"
    );

    assert.equal(await queued.getState(), "delayed");
});

test("recovers terminal failed BullMQ jobs", async () => {
    const job = await createJob({
        attempts: 2
    });

    await createTerminalQueueJob(job.id, true);

    assert.equal(
        await reconcileStorageDeletionJobs(),
        1
    );

    const stored = await getJob(job.id);

    assert.equal(stored.status, "PENDING");
    assert.equal(stored.attempts, 2);

    assert.ok(
        !(await storageDeletionQueue.getJob(
            `storage-deletion-${job.id}`
        ))
    );
});

test("recovers completed BullMQ jobs with nonterminal PostgreSQL state", async () => {
    const job = await createJob({
        attempts: 1
    });

    await createTerminalQueueJob(job.id, false);

    await reconcileStorageDeletionJobs();

    const stored = await getJob(job.id);

    assert.equal(stored.status, "PENDING");
    assert.equal(stored.attempts, 1);

    assert.ok(
        !(await storageDeletionQueue.getJob(
            `storage-deletion-${job.id}`
        ))
    );
});

// --------------------------------------------------
// Durable attempt limit
// --------------------------------------------------

test("marks exhausted missing Redis jobs FAILED", async () => {
    const job = await createJob({
        attempts: STORAGE_DELETION_MAX_ATTEMPTS
    });

    await reconcileStorageDeletionJobs();

    const stored = await getJob(job.id);

    assert.equal(stored.status, "FAILED");

    assert.equal(
        stored.attempts,
        STORAGE_DELETION_MAX_ATTEMPTS
    );

    assert.match(
        stored.lastError,
        /Attempt limit exhausted/
    );
});

test("marks exhausted expired processing jobs FAILED", async () => {
    const job = await createJob({
        status: "PROCESSING",
        attempts: STORAGE_DELETION_MAX_ATTEMPTS,
        lockedBy: "crashed-worker",
        lockedOffset: -180
    });

    await reconcileStorageDeletionJobs();

    const stored = await getJob(job.id);

    assert.equal(stored.status, "FAILED");
    assert.equal(stored.lockedBy, null);
    assert.equal(stored.lockedAt, null);
});

test("marks exhausted terminal BullMQ jobs FAILED", async () => {
    const job = await createJob({
        attempts: STORAGE_DELETION_MAX_ATTEMPTS
    });

    await createTerminalQueueJob(job.id, true);

    await reconcileStorageDeletionJobs();

    assert.equal(
        (await getJob(job.id)).status,
        "FAILED"
    );
});

test("marks exhausted PENDING records FAILED", async () => {
    const job = await createJob({
        status: "PENDING",
        attempts: STORAGE_DELETION_MAX_ATTEMPTS
    });

    await reconcileStorageDeletionJobs();

    assert.equal(
        (await getJob(job.id)).status,
        "FAILED"
    );
});

test("worker cannot claim a job beyond its durable attempt limit", async () => {
    const job = await createJob({
        attempts: STORAGE_DELETION_MAX_ATTEMPTS
    });

    assert.equal(
        await claimStorageJob(job.id),
        null
    );

    assert.equal(
        (await getJob(job.id)).attempts,
        STORAGE_DELETION_MAX_ATTEMPTS
    );
});

// --------------------------------------------------
// Concurrency and ownership
// --------------------------------------------------

test("stale reconciliation candidate cannot overwrite worker ownership", async () => {
    const job = await createJob();

    const candidates =
        await getReconciliationCandidates();

    const candidate = candidates.find(
        candidate => candidate.id === job.id
    );

    assert.ok(candidate);

    const claimed = await claimStorageJob(job.id);

    assert.ok(claimed);

    assert.equal(
        await resetForDispatch(
            candidate,
            "Stale reconciliation"
        ),
        false
    );

    const stored = await getJob(job.id);

    assert.equal(stored.status, "PROCESSING");
    assert.equal(stored.lockedBy, claimed.lockedBy);
});

test("renewed processing lease prevents stale reconciliation", async () => {
    const job = await createJob({
        status: "PROCESSING",
        attempts: 1,
        lockedBy: "worker-token",
        lockedOffset: -180
    });

    const candidates =
        await getReconciliationCandidates();

    const candidate = candidates.find(
        candidate => candidate.id === job.id
    );

    assert.ok(candidate);

    await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET "lockedAt" = NOW()
        WHERE id = $1
        `,
        [job.id]
    );

    assert.equal(
        await resetForDispatch(
            candidate,
            "Stale recovery"
        ),
        false
    );

    assert.equal(
        (await getJob(job.id)).status,
        "PROCESSING"
    );
});

test("stale failure update cannot overwrite completed state", async () => {
    const job = await createJob({
        attempts: STORAGE_DELETION_MAX_ATTEMPTS
    });

    const candidates =
        await getReconciliationCandidates();

    const candidate = candidates.find(
        candidate => candidate.id === job.id
    );

    assert.ok(candidate);

    await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET
            status = 'COMPLETED',
            "completedAt" = NOW()
        WHERE id = $1
        `,
        [job.id]
    );

    assert.equal(
        await markReconciliationFailed(
            candidate,
            "Stale failure"
        ),
        false
    );

    assert.equal(
        (await getJob(job.id)).status,
        "COMPLETED"
    );
});

test("concurrent reconciliation resets a missing job only once", async () => {
    const job = await createJob();

    const candidates =
        await getReconciliationCandidates();

    const candidate = candidates.find(
        candidate => candidate.id === job.id
    );

    assert.ok(candidate);

    const results = await Promise.all([
        reconcileStorageJob(candidate),
        reconcileStorageJob(candidate),
        reconcileStorageJob(candidate)
    ]);

    assert.equal(
        results.filter(Boolean).length,
        1
    );

    assert.equal(
        (await getJob(job.id)).status,
        "PENDING"
    );
});

// --------------------------------------------------
// End-to-end recovery
// --------------------------------------------------

test("missing Redis job is recovered, dispatched and completed", async () => {
    const job = await createJob({
        attempts: 1
    });

    assert.equal(
        await reconcileStorageDeletionJobs(),
        1
    );

    assert.equal(
        await dispatchBatch(),
        1
    );

    assert.equal(
        (await getJob(job.id)).status,
        "DISPATCHED"
    );

    let deletionCalls = 0;

    const worker = new Worker(
        STORAGE_DELETION_QUEUE,
        (bullJob) => processStorageDeletionJob(
            bullJob,
            {
                deleteStorageObject: async () => {
                    deletionCalls++;
                }
            }
        ),
        {
            connection: redisConnection,
            concurrency: 1
        }
    );

    worker.on("error", console.error);

    try {
        await worker.waitUntilReady();

        await waitFor(async () => {
            const queued =
                await storageDeletionQueue.getJob(
                    `storage-deletion-${job.id}`
                );

            return queued &&
                (await queued.getState()) === "completed";
        });

        const stored = await getJob(job.id);

        assert.equal(deletionCalls, 1);
        assert.equal(stored.status, "COMPLETED");
        assert.equal(stored.attempts, 2);
        assert.ok(stored.completedAt);

    } finally {
        await worker.close();
    }
});

test("concurrent reconciliation of a terminal Redis job", async () => {

    const job = await createJob({
        attempts: 2
    });

    await createTerminalQueueJob(job.id, true);

    const candidates =
        await getReconciliationCandidates();

    const candidate = candidates.find(
        candidate => candidate.id === job.id
    );

    assert.ok(candidate);

    const results = await Promise.allSettled([
        reconcileStorageJob(candidate),
        reconcileStorageJob(candidate),
        reconcileStorageJob(candidate)
    ]);

    const successfulUpdates = results.filter(
        result =>
            result.status === "fulfilled" &&
            result.value === true
    );

    assert.equal(successfulUpdates.length, 1);

    const stored = await getJob(job.id);

    assert.equal(stored.status, "PENDING");
    assert.equal(stored.attempts, 2);
    assert.equal(stored.lockedBy, null);
    assert.equal(stored.lockedAt, null);

    assert.ok(
        !(await storageDeletionQueue.getJob(
            `storage-deletion-${job.id}`
        ))
    );

    assert.equal(await dispatchBatch(), 1);

    assert.equal(
        (await getJob(job.id)).status,
        "DISPATCHED"
    );

    assert.equal(
        await storageDeletionQueue.getWaitingCount(),
        1
    );
});

test("recovers interruption between terminal job removal and database reset", async () => {

    const job = await createJob({
        attempts: 2
    });

    const queued =
        await createTerminalQueueJob(job.id, true);

    // Simulate a reconciler crashing after removing
    // the Redis job but before updating PostgreSQL.

    await queued.remove();

    assert.equal(
        (await getJob(job.id)).status,
        "DISPATCHED"
    );

    assert.equal(
        await reconcileStorageDeletionJobs(),
        1
    );

    assert.equal(
        (await getJob(job.id)).status,
        "PENDING"
    );

    assert.equal(await dispatchBatch(), 1);

    const stored = await getJob(job.id);

    assert.equal(stored.status, "DISPATCHED");
    assert.equal(stored.attempts, 2);

    assert.equal(
        await storageDeletionQueue.getWaitingCount(),
        1
    );
});

test("skips reconciliation when another session holds the advisory lock", async () => {

    const job = await createJob();

    const client = await pgPool.connect();

    try {

        await client.query(
            "SELECT pg_advisory_lock($1::bigint)",
            [82027001]
        );

        assert.equal(
            await reconcileStorageDeletionJobs(),
            0
        );

        assert.equal(
            (await getJob(job.id)).status,
            "DISPATCHED"
        );

    } finally {

        try {
            await client.query(
                "SELECT pg_advisory_unlock($1::bigint)",
                [82027001]
            );
        } finally {
            client.release(true);
        }
    }

    assert.equal(
        await reconcileStorageDeletionJobs(),
        1
    );

    assert.equal(
        (await getJob(job.id)).status,
        "PENDING"
    );
});

test("concurrent reconciliation batches recover a record only once", async () => {

    const job = await createJob();

    const results = await Promise.all([
        reconcileStorageDeletionJobs(),
        reconcileStorageDeletionJobs(),
        reconcileStorageDeletionJobs()
    ]);

    assert.equal(
        results.reduce((sum, count) => sum + count, 0),
        1
    );

    assert.equal(
        (await getJob(job.id)).status,
        "PENDING"
    );
});