import "dotenv/config";
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

// Safety checks before importing database and Redis clients.
assert.equal(
    new URL(process.env.DATABASE_URL).pathname,
    "/voca_outbox_test",
    "Tests must use the isolated PostgreSQL database"
);

const redisUrl = new URL(process.env.REDIS_URL);

assert.ok(
    ["localhost", "127.0.0.1"].includes(redisUrl.hostname)
);

assert.equal(
    redisUrl.port,
    "6380",
    "Tests must use the isolated Redis instance"
);

const { pgPool } = await import("../src/config/postgres.ts");

const {
    redisConnection,
    redisPublisherConnection
} = await import("../src/config/redis.ts");

const {
    storageDeletionQueue
} = await import("../src/queues/storage-deletion.queue.ts");

const {
    claimPendingJobs,
    recoverExpiredClaims,
    publishJob,
    markAsDispatched,
    dispatchBatch,
    runDispatcher
} = await import(
    "../src/dispatchers/storage-deletion.dispatcher.ts"
);

// --------------------------------------------------
// Helpers
// --------------------------------------------------

async function createJob({
    status = "PENDING",
    availableOffset = 0,
    lockedOffset = null,
    lockedBy = null
} = {}) {
    const result = await pgPool.query(
        `
        INSERT INTO public."storageDeletionJob"
        (
            "storageProvider",
            "storageKey",
            status,
            "availableAt",
            "lockedAt",
            "lockedBy"
        )
        VALUES (
            'r2',
            $1,
            $2,
            NOW() + ($3 * INTERVAL '1 second'),
            CASE
                WHEN $4::integer IS NULL THEN NULL
                ELSE NOW() + ($4 * INTERVAL '1 second')
            END,
            $5
        )
        RETURNING *
        `,
        [
            `audio/${randomUUID()}`,
            status,
            availableOffset,
            lockedOffset,
            lockedBy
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

async function cleanTestEnvironment() {
    await storageDeletionQueue.obliterate({ force: true });

    await pgPool.query(
        `DELETE FROM public."storageDeletionJob"`
    );
}

// --------------------------------------------------
// Lifecycle
// --------------------------------------------------

before(async () => {
    await storageDeletionQueue.waitUntilReady();
    await redisPublisherConnection.ping();
});

beforeEach(async () => {
    await cleanTestEnvironment();
});

after(async () => {
    try {
        await cleanTestEnvironment();
    } finally {
        try {
            await storageDeletionQueue.close();
        } finally {
            redisPublisherConnection.disconnect();
            redisConnection.disconnect();
            await pgPool.end();
        }
    }
});

// --------------------------------------------------
// Test 1: Claim pending jobs
// --------------------------------------------------

test("claims pending jobs atomically", async () => {
    const job = await createJob();

    const claimed = await claimPendingJobs();

    assert.equal(claimed.length, 1);
    assert.equal(claimed[0].id, job.id);

    const updated = await getJob(job.id);

    assert.equal(updated.status, "DISPATCHING");
    assert.ok(updated.lockedAt);
    assert.ok(updated.lockedBy);
    assert.equal(updated.lockedBy, claimed[0].lockedBy);
});

// --------------------------------------------------
// Test 2: Future jobs
// --------------------------------------------------

test("does not claim jobs before availableAt", async () => {
    const job = await createJob({
        availableOffset: 60
    });

    const claimed = await claimPendingJobs();

    assert.equal(claimed.length, 0);

    const updated = await getJob(job.id);

    assert.equal(updated.status, "PENDING");
    assert.equal(updated.lockedBy, null);
});

// --------------------------------------------------
// Test 3: Batch limit
// --------------------------------------------------

test("claims a maximum of ten jobs per batch", async () => {
    for (let i = 0; i < 15; i++) {
        await createJob();
    }

    const claimed = await claimPendingJobs();

    assert.equal(claimed.length, 10);

    const result = await pgPool.query(
        `
        SELECT COUNT(*)::integer AS count
        FROM public."storageDeletionJob"
        WHERE status = 'PENDING'
        `
    );

    assert.equal(result.rows[0].count, 5);
});

// --------------------------------------------------
// Test 4: Concurrent claiming
// --------------------------------------------------

test("concurrent claims do not overlap", async () => {
    for (let i = 0; i < 20; i++) {
        await createJob();
    }

    const [first, second] = await Promise.all([
        claimPendingJobs(),
        claimPendingJobs()
    ]);

    assert.equal(first.length, 10);
    assert.equal(second.length, 10);

    const ids = [
        ...first.map(job => job.id),
        ...second.map(job => job.id)
    ];

    assert.equal(new Set(ids).size, 20);
});

// --------------------------------------------------
// Test 5: Skip locked rows
// --------------------------------------------------

test("skips rows locked by another transaction", async () => {
    const first = await createJob();
    const second = await createJob();

    const client = await pgPool.connect();

    try {
        await client.query("BEGIN");

        await client.query(
            `
            SELECT id
            FROM public."storageDeletionJob"
            WHERE id = $1
            FOR UPDATE
            `,
            [first.id]
        );

        const claimed = await claimPendingJobs();

        assert.equal(claimed.length, 1);
        assert.equal(claimed[0].id, second.id);
    } finally {
        try {
            await client.query("ROLLBACK");
        } finally {
            client.release();
        }
    }
});

// --------------------------------------------------
// Test 6: Expired lease recovery
// --------------------------------------------------

test("recovers expired dispatcher claims", async () => {
    const job = await createJob({
        status: "DISPATCHING",
        lockedOffset: -120,
        lockedBy: "expired-dispatcher"
    });

    const recovered = await recoverExpiredClaims();

    assert.equal(recovered, 1);

    const updated = await getJob(job.id);

    assert.equal(updated.status, "PENDING");
    assert.equal(updated.lockedAt, null);
    assert.equal(updated.lockedBy, null);
});

// --------------------------------------------------
// Test 7: Active lease protection
// --------------------------------------------------

test("does not recover an active claim", async () => {
    const job = await createJob({
        status: "DISPATCHING",
        lockedOffset: -10,
        lockedBy: "active-dispatcher"
    });

    const recovered = await recoverExpiredClaims();

    assert.equal(recovered, 0);

    const updated = await getJob(job.id);

    assert.equal(updated.status, "DISPATCHING");
    assert.equal(updated.lockedBy, "active-dispatcher");
});

// --------------------------------------------------
// Test 8: Successful publication
// --------------------------------------------------

test("publishes a job and marks it as dispatched", async () => {
    const job = await createJob();

    const count = await dispatchBatch();

    assert.equal(count, 1);

    const updated = await getJob(job.id);

    assert.equal(updated.status, "DISPATCHED");
    assert.equal(updated.lockedBy, null);
    assert.equal(updated.lockedAt, null);

    const queuedJob = await storageDeletionQueue.getJob(
        `storage-deletion-${job.id}`
    );

    assert.ok(queuedJob);
    assert.equal(queuedJob.name, "delete-audio");
    assert.equal(queuedJob.data.outboxId, job.id);
});

// --------------------------------------------------
// Test 9: Duplicate publication
// --------------------------------------------------

test("duplicate publication creates only one BullMQ job", async () => {
    const job = await createJob();

    const [claimed] = await claimPendingJobs();

    await Promise.all([
        publishJob(claimed),
        publishJob(claimed)
    ]);

    const waiting = await storageDeletionQueue.getWaiting();

    assert.equal(waiting.length, 1);

    assert.equal(
        waiting[0].id,
        `storage-deletion-${job.id}`
    );
});

// --------------------------------------------------
// Test 10: Stale claim protection
// --------------------------------------------------

test("stale dispatcher cannot overwrite a newer claim", async () => {
    const job = await createJob();

    const [oldClaim] = await claimPendingJobs();

    await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET "lockedAt" = NOW() - INTERVAL '120 seconds'
        WHERE id = $1
        `,
        [job.id]
    );

    await recoverExpiredClaims();

    const [newClaim] = await claimPendingJobs();

    assert.notEqual(
        oldClaim.lockedBy,
        newClaim.lockedBy
    );

    const staleUpdate = await markAsDispatched(oldClaim);

    assert.equal(staleUpdate, false);

    const updated = await getJob(job.id);

    assert.equal(updated.status, "DISPATCHING");
    assert.equal(updated.lockedBy, newClaim.lockedBy);
});

// --------------------------------------------------
// Test 11: Crash after publication
// --------------------------------------------------

test("recovers publication without creating duplicate jobs", async () => {
    const job = await createJob();

    const [claimed] = await claimPendingJobs();

    // Simulate publication followed by a dispatcher crash.
    await publishJob(claimed);

    // No markAsDispatched() call.

    await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET "lockedAt" = NOW() - INTERVAL '120 seconds'
        WHERE id = $1
        `,
        [job.id]
    );

    await dispatchBatch();

    const updated = await getJob(job.id);

    assert.equal(updated.status, "DISPATCHED");

    const waiting = await storageDeletionQueue.getWaiting();

    assert.equal(waiting.length, 1);
});

// --------------------------------------------------
// Test 12: Worker advances state before dispatcher
// --------------------------------------------------

test("dispatcher cannot overwrite completed worker state", async () => {
    const job = await createJob();

    const [claimed] = await claimPendingJobs();

    await publishJob(claimed);

    // Simulate a worker completing before the dispatcher
    // records successful publication.
    await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET status = 'COMPLETED',
            "completedAt" = NOW(),
            "lockedAt" = NULL,
            "lockedBy" = NULL
        WHERE id = $1
        `,
        [job.id]
    );

    const updated = await markAsDispatched(claimed);

    assert.equal(updated, false);

    const record = await getJob(job.id);

    assert.equal(record.status, "COMPLETED");
});

// --------------------------------------------------
// Test 13: Polling cancellation
// --------------------------------------------------

test("dispatcher polling loop stops when aborted", async () => {
    const controller = new AbortController();

    const running = runDispatcher(controller.signal);

    try {
        await sleep(200);
    } finally {
        controller.abort();
        await running;
    }

    assert.equal(controller.signal.aborted, true);
});