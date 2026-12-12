import "dotenv/config";

import assert from "node:assert/strict";
import { Worker } from "bullmq";
import { setTimeout as sleep } from "node:timers/promises";

// Safety checks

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

const mode = process.argv[2];

assert.ok(
    ["crash", "recover"].includes(mode),
    "Expected crash or recover mode"
);

// Imports

const { pgPool } = await import(
    "../../src/config/postgres.ts"
);

const {
    redisConnection,
    redisPublisherConnection
} = await import(
    "../../src/config/redis.ts"
);

const {
    STORAGE_DELETION_QUEUE,
    storageDeletionQueue
} = await import(
    "../../src/queues/storage-deletion.queue.ts"
);

const {
    processStorageDeletionJob
} = await import(
    "../../src/workers/storage-deletion.worker.ts"
);

// Simulated storage deletion

const worker = new Worker(
    STORAGE_DELETION_QUEUE,

    async (job) => {

        await processStorageDeletionJob(job, {

            deleteStorageObject: async (claimedJob) => {

                console.log(
                    `Claimed PostgreSQL job ${claimedJob.id}`
                );

                console.log(
                    `Processing attempt: ${claimedJob.attempts}`
                );

                if (mode === "crash") {

                    console.log(
                        "Simulating abrupt worker termination"
                    );

                    process.exit(99);
                }

                console.log(
                    "Simulating successful storage deletion"
                );

                await sleep(1000);
            }
        });
    },

    {
        connection: redisConnection,
        concurrency: 1,
        lockDuration: 10000,
        stalledInterval: 5000,
        maxStalledCount: 1
    }
);

worker.on("ready", () => {
    console.log(`Test worker ready in ${mode} mode`);
});

worker.on("stalled", (jobId) => {
    console.log(`Detected stalled job: ${jobId}`);
});

worker.on("completed", (job) => {
    console.log(`Completed job: ${job.id}`);
});

worker.on("failed", (job, error) => {
    console.error(
        `Job ${job?.id} failed:`,
        error.message
    );
});

worker.on("error", console.error);

// Graceful shutdown for recovery mode

let shutdownPromise;

function shutdown() {

    if (shutdownPromise) {
        return shutdownPromise;
    }

    shutdownPromise = (async () => {

        console.log("Stopping test worker");

        try {
            await worker.close();
            await storageDeletionQueue.close();
        } finally {
            redisConnection.disconnect();
            redisPublisherConnection.disconnect();
            await pgPool.end();
        }

        console.log("Test worker stopped");
    })();

    return shutdownPromise;
}

process.on("SIGINT", () => {
    shutdown().catch(console.error);
});

process.on("SIGTERM", () => {
    shutdown().catch(console.error);
});