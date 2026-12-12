import { pgPool } from "../config/postgres.js";

import {
    redisPublisherConnection
} from "../config/redis.js";

import {
    storageDeletionQueue
} from "../queues/storage-deletion.queue.js";

import {
    STORAGE_DELETION_MAX_ATTEMPTS,
    PROCESSING_LEASE_MS,
    RECONCILIATION_BATCH_SIZE
} from "../config/storage-deletion.js";

const RECONCILIATION_LOCK_ID = 82027001;

interface ReconciliationCandidate {
    id: number;
    status: string;
    attempts: number;
    lockedBy: string | null;
    lockedAt: Date | null;
}

let lastScannedId = 0;

// --------------------------------------------------
// Find reconciliation candidates
// --------------------------------------------------

export async function getReconciliationCandidates():
    Promise<ReconciliationCandidate[]> {

    const result =
        await pgPool.query<ReconciliationCandidate>(
            `
            SELECT
                id,
                status,
                attempts,
                "lockedBy",
                "lockedAt"
            FROM public."storageDeletionJob"
            WHERE id > $1
              AND (
                  status = 'DISPATCHED'
                  OR (
                      status = 'PROCESSING'
                      AND (
                          "lockedAt" IS NULL
                          OR "lockedAt" <= NOW() -
                              ($2 * INTERVAL '1 millisecond')
                      )
                  )
                  OR (
                      status = 'PENDING'
                      AND attempts >= $3
                  )
              )
            ORDER BY id
            LIMIT $4
            `,
            [
                lastScannedId,
                PROCESSING_LEASE_MS,
                STORAGE_DELETION_MAX_ATTEMPTS,
                RECONCILIATION_BATCH_SIZE
            ]
        );

    const rows = result.rows;

    if (rows.length < RECONCILIATION_BATCH_SIZE) {
        lastScannedId = 0;
    } else {
        lastScannedId = rows[rows.length - 1]!.id;
    }

    return rows;
}

// --------------------------------------------------
// Reset a recoverable record
// --------------------------------------------------

export async function resetForDispatch(
    candidate: ReconciliationCandidate,
    reason: string
): Promise<boolean> {

    const result = await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET
            status = 'PENDING',
            "availableAt" = NOW(),
            "lockedAt" = NULL,
            "lockedBy" = NULL,
            "lastError" = $5
        WHERE id = $1
          AND status = $2
          AND attempts = $3
          AND "lockedBy" IS NOT DISTINCT FROM $4
          AND attempts < $6
          AND (
              status <> 'PROCESSING'
              OR "lockedAt" IS NULL
              OR "lockedAt" <= NOW() -
                  ($7 * INTERVAL '1 millisecond')
          )
        `,
        [
            candidate.id,
            candidate.status,
            candidate.attempts,
            candidate.lockedBy,
            reason.slice(0, 1000),
            STORAGE_DELETION_MAX_ATTEMPTS,
            PROCESSING_LEASE_MS
        ]
    );

    return result.rowCount === 1;
}

// --------------------------------------------------
// Record exhausted attempts
// --------------------------------------------------

export async function markReconciliationFailed(
    candidate: ReconciliationCandidate,
    reason: string
): Promise<boolean> {

    const result = await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET
            status = 'FAILED',
            "lockedAt" = NULL,
            "lockedBy" = NULL,
            "lastError" = $5
        WHERE id = $1
          AND status = $2
          AND attempts = $3
          AND "lockedBy" IS NOT DISTINCT FROM $4
          AND attempts >= $6
          AND (
              status <> 'PROCESSING'
              OR "lockedAt" IS NULL
              OR "lockedAt" <= NOW() -
                  ($7 * INTERVAL '1 millisecond')
          )
        `,
        [
            candidate.id,
            candidate.status,
            candidate.attempts,
            candidate.lockedBy,
            reason.slice(0, 1000),
            STORAGE_DELETION_MAX_ATTEMPTS,
            PROCESSING_LEASE_MS
        ]
    );

    return result.rowCount === 1;
}

// --------------------------------------------------
// Reconcile an individual record
// --------------------------------------------------

export async function reconcileStorageJob(
    candidate: ReconciliationCandidate
): Promise<boolean> {

    if (redisPublisherConnection.status !== "ready") {
        throw new Error(
            "Redis publisher connection is not ready"
        );
    }

    const jobId = `storage-deletion-${candidate.id}`;

    const queuedJob =
        await storageDeletionQueue.getJob(jobId);

    if (queuedJob) {

        const state = await queuedJob.getState();

        // Do not interfere with jobs BullMQ can
        // still execute or recover.

        if (
            state !== "completed" &&
            state !== "failed"
        ) {
            return false;
        }

        if (
            candidate.attempts >=
            STORAGE_DELETION_MAX_ATTEMPTS
        ) {
            return markReconciliationFailed(
                candidate,
                `Attempt limit exhausted; BullMQ state: ${state}`
            );
        }

        // Remove the terminal Redis job so its
        // deterministic ID can be reused.

        await queuedJob.remove();

        return resetForDispatch(
            candidate,
            `Recovering terminal BullMQ job: ${state}`
        );
    }

    // Redis no longer contains the corresponding job.

    if (
        candidate.attempts >=
        STORAGE_DELETION_MAX_ATTEMPTS
    ) {
        return markReconciliationFailed(
            candidate,
            "Attempt limit exhausted; Redis job missing"
        );
    }

    return resetForDispatch(
        candidate,
        "Recovering missing Redis job"
    );
}

// --------------------------------------------------
// Execute one reconciliation batch
// --------------------------------------------------

export async function reconcileStorageDeletionJobs():
    Promise<number> {

    if (redisPublisherConnection.status !== "ready") {
        return 0;
    }

    const client = await pgPool.connect();

    let lockAcquired = false;
    let discardConnection = false;

    try {

        const result = await client.query(
            `
            SELECT pg_try_advisory_lock($1::bigint)
                AS acquired
            `,
            [RECONCILIATION_LOCK_ID]
        );

        lockAcquired = result.rows[0].acquired;

        if (!lockAcquired) {
            return 0;
        }

        const candidates =
            await getReconciliationCandidates();

        let reconciledCount = 0;

        for (const candidate of candidates) {

            try {

                const reconciled =
                    await reconcileStorageJob(candidate);

                if (reconciled) {
                    reconciledCount++;
                }

            } catch (error) {

                console.error(
                    `Reconciliation failed for job ${candidate.id}:`,
                    error
                );
            }
        }

        return reconciledCount;

    } catch (error) {

        discardConnection = true;
        throw error;

    } finally {

        try {

            if (lockAcquired) {

                const result = await client.query(
                    `
                    SELECT pg_advisory_unlock($1::bigint)
                        AS released
                    `,
                    [RECONCILIATION_LOCK_ID]
                );

                if (!result.rows[0].released) {
                    discardConnection = true;
                }
            }

        } catch (error) {

            discardConnection = true;

            console.error(
                "Failed to release reconciliation lock:",
                error
            );

        } finally {

            client.release(discardConnection);
        }
    }
}