//Worker startup, lifecycle and shutdown
import { Worker } from "bullmq";

import {
    redisConnection,
    redisPublisherConnection
} from "../config/redis.js";

import { pgPool } from "../config/postgres.js";

import {
    STORAGE_DELETION_QUEUE,
    storageDeletionQueue,
    type StorageDeletionJobData
} from "../queues/storage-deletion.queue.js";

import {
    processStorageDeletionJob
} from "./storage-deletion.worker.js";


const worker = new Worker<StorageDeletionJobData>(
    STORAGE_DELETION_QUEUE,
    (job) => processStorageDeletionJob(job),
    {
        connection: redisConnection,
        concurrency: 5,
        autorun: false
    }
);

worker.on("ready", () => {
    console.log("Storage deletion worker is ready");
});

worker.on("completed", (job) => {
    console.log(`Storage deletion job ${job.id} completed`);
});

worker.on("failed", (job, error) => {
    console.error(
        `Storage deletion job ${job?.id ?? "unknown"} failed:`,
        error
    );
});

worker.on("error", (error) => {
    console.error("Storage deletion worker error:", error);
});

worker.on("stalled", (jobId) => {
    console.warn(`Storage deletion job ${jobId} stalled`);
});

let shutdownPromise: Promise<void> | undefined;

function shutdown(signal: string): Promise<void> {
    if (shutdownPromise) {
        return shutdownPromise;
    }

    shutdownPromise = (async () => {
        console.log(
            `Received ${signal}. Shutting down worker...`
        );

        try {
            await worker.close();
        } finally {
            try {
                await storageDeletionQueue.close();
            } finally {
                redisConnection.disconnect();
                redisPublisherConnection.disconnect();
                await pgPool.end();
            }
        }

        console.log("Storage deletion worker stopped");
    })();

    return shutdownPromise;
}

function handleShutdown(signal: string): void {
    void shutdown(signal).catch((error) => {
        console.error("Worker shutdown failed:", error);
        process.exitCode = 1;
    });
}

process.on("SIGINT", () => handleShutdown("SIGINT"));
process.on("SIGTERM", () => handleShutdown("SIGTERM"));

async function main(): Promise<void> {
    console.log("Starting storage deletion worker");

    try {
        await worker.run();
    } catch (error) {
        console.error("Worker terminated unexpectedly:", error);
        process.exitCode = 1;
    } finally {
        await shutdown("worker termination");
    }
}

main().catch((error) => {
    console.error("Storage deletion worker failed:", error);
    process.exitCode = 1;
});