import { runDispatcher } from "./storage-deletion.dispatcher.js";
import { pgPool } from "../config/postgres.js";
import {
    redisConnection,
    redisPublisherConnection
} from "../config/redis.js";
import { storageDeletionQueue } from "../queues/storage-deletion.queue.js";

const controller = new AbortController();

function shutdown(signal: string): void {
    if (controller.signal.aborted) {
        return;
    }

    console.log(`Received ${signal}. Shutting down dispatcher...`);

    controller.abort();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

async function main(): Promise<void> {
    try {
        await runDispatcher(controller.signal);
    } catch (error) {
        console.error("Dispatcher terminated unexpectedly:", error);
        process.exitCode = 1;
    } finally {
        try {
            await storageDeletionQueue.close();
        } finally {
            redisPublisherConnection.disconnect();
            redisConnection.disconnect();

            await pgPool.end();
        }
    }
}

main().catch((error) => {
    console.error("Dispatcher shutdown failed:", error);
    process.exitCode = 1;
});