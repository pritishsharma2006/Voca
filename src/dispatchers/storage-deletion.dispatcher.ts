import { randomUUID } from "node:crypto";
import { pgPool } from "../config/postgres.js";
import { redisPublisherConnection } from "../config/redis.js";
import { storageDeletionQueue } from "../queues/storage-deletion.queue.js";
import { setTimeout as sleep } from "node:timers/promises";
import {
    reconcileStorageDeletionJobs
} from "../reconcilers/storage-deletion.reconciler.js";

import {
    RECONCILIATION_INTERVAL_MS
} from "../config/storage-deletion.js";

const BATCH_SIZE = 10;
const POLL_INTERVAL_MS = 2000;
const LEASE_TIMEOUT_MS = 60000;
const DISPATCH_RETRY_DELAY_MS = 5000;

const DISPATCHER_ID = randomUUID();

interface ClaimedJob {
    id: number;
    lockedBy: string;
}

export async function claimPendingJobs(): Promise<ClaimedJob[]> {
    const claimToken = `${DISPATCHER_ID}-${randomUUID()}`;

    const result = await pgPool.query<ClaimedJob>(
        `
        WITH selected_jobs AS (
            SELECT id
            FROM public."storageDeletionJob"
            WHERE status = 'PENDING'
              AND "availableAt" <= NOW()
            ORDER BY id
            LIMIT $1
            FOR UPDATE SKIP LOCKED
        )
        UPDATE public."storageDeletionJob" AS job
        SET status = 'DISPATCHING',
            "lockedAt" = NOW(),
            "lockedBy" = $2
        FROM selected_jobs
        WHERE job.id = selected_jobs.id
        RETURNING job.id, job."lockedBy"
        `,
        [BATCH_SIZE, claimToken]
    );

    return result.rows;
}

export async function recoverExpiredClaims(): Promise<number> {
    const result = await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET status = 'PENDING',
            "lockedAt" = NULL,
            "lockedBy" = NULL,
            "availableAt" = NOW()
        WHERE status = 'DISPATCHING'
          AND "lockedAt" <= NOW() - ($1 * INTERVAL '1 millisecond')
        `,
        [LEASE_TIMEOUT_MS]
    );

    return result.rowCount ?? 0;
}

export async function publishJob(
    job: ClaimedJob
): Promise<void> {
    if (redisPublisherConnection.status !== "ready") {
        throw new Error("Redis publisher connection is not ready");
    }

    await storageDeletionQueue.add(
        "delete-audio",
        { outboxId: job.id },
        { jobId: `storage-deletion-${job.id}` }
    );
}

export async function markAsDispatched(job: ClaimedJob): Promise<boolean> {
    const result = await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET status = 'DISPATCHED',
            "lockedAt" = NULL,
            "lockedBy" = NULL,
            "lastError" = NULL
        WHERE id = $1
          AND status = 'DISPATCHING'
          AND "lockedBy" = $2
        `,
        [job.id, job.lockedBy]
    );

    return result.rowCount === 1;
}

async function markDispatchFailed(
    job: ClaimedJob,
    error: unknown
): Promise<boolean> {
    const errorMessage =
        error instanceof Error ? error.message : String(error);

    const result = await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET status = 'PENDING',
            "lockedAt" = NULL,
            "lockedBy" = NULL,
            "lastError" = $3,
            "availableAt" = NOW() + ($4 * INTERVAL '1 millisecond')
        WHERE id = $1
          AND status = 'DISPATCHING'
          AND "lockedBy" = $2
        `,
        [
            job.id,
            job.lockedBy,
            errorMessage.slice(0, 1000),
            DISPATCH_RETRY_DELAY_MS
        ]
    );

    return result.rowCount === 1;
}

export async function dispatchBatch(): Promise<number> {
    await recoverExpiredClaims();

    const jobs = await claimPendingJobs();

    for (const job of jobs) {
        try {
            await publishJob(job);
        } catch (error) {
            await markDispatchFailed(job, error);
            continue;
        }

        await markAsDispatched(job);
    }

    return jobs.length;
}

export async function runDispatcher(
    signal: AbortSignal
): Promise<void> {

    console.log("Storage deletion dispatcher started");

    let nextReconciliationAt = 0;

    while (!signal.aborted) {

        if (Date.now() >= nextReconciliationAt) {

            try {
                const reconciledCount =
                    await reconcileStorageDeletionJobs();

                if (reconciledCount > 0) {
                    console.log(
                        `Reconciled ${reconciledCount} storage deletion jobs`
                    );
                }

            } catch (error) {
                console.error(
                    "Reconciliation cycle failed:",
                    error
                );
            } finally {
                nextReconciliationAt =
                    Date.now() + RECONCILIATION_INTERVAL_MS;
            }
        }

        if (signal.aborted) {
            break;
        }

        try {
            const claimedCount = await dispatchBatch();

            if (claimedCount > 0) {
                console.log(
                    `Claimed ${claimedCount} storage deletion jobs`
                );
            }

        } catch (error) {
            console.error(
                "Dispatcher cycle failed:",
                error
            );
        }

        if (signal.aborted) {
            break;
        }

        try {
            await sleep(
                POLL_INTERVAL_MS,
                undefined,
                { signal }
            );
        } catch (error) {
            if (!signal.aborted) {
                throw error;
            }
        }
    }

    console.log("Storage deletion dispatcher stopped");
}