// Job processing and business logic
import { randomUUID } from "node:crypto";
import { pgPool } from "../config/postgres.js";
import { audioStorage } from "../services/audio-storage-instance.js";
import { getCloudinary } from "../config/cloudinary.js";
import type { Job } from "bullmq";
import type { StorageDeletionJobData } from "../queues/storage-deletion.queue.js";
import { setTimeout as sleep } from "node:timers/promises";
import {
    STORAGE_DELETION_MAX_ATTEMPTS,
    PROCESSING_LEASE_MS,
    LEASE_RENEWAL_INTERVAL_MS
} from "../config/storage-deletion.js";

const WORKER_ID = randomUUID();

interface ClaimedStorageJob {
    id: number;
    storageProvider: string;
    storageKey: string | null;
    cloudinaryPublicId: string | null;
    attempts: number;
    lockedBy: string;
}

interface WorkerDependencies {
    deleteStorageObject: (
        job: ClaimedStorageJob
    ) => Promise<void>;
}

export async function claimStorageJob(
    outboxId: number
): Promise<ClaimedStorageJob | null> {

    const claimToken = `${WORKER_ID}-${randomUUID()}`;

    const result = await pgPool.query<ClaimedStorageJob>(
        `
        UPDATE public."storageDeletionJob"
        SET
            status = 'PROCESSING',
            "lockedAt" = NOW(),
            "lockedBy" = $2,
            attempts = attempts + 1
        WHERE id = $1
          AND attempts < $4
          AND (
              status IN ('PENDING', 'DISPATCHING', 'DISPATCHED')
              OR (
                  status = 'PROCESSING'
                  AND "lockedAt" <= NOW() -
                      ($3 * INTERVAL '1 millisecond')
              )
          )
        RETURNING
            id,
            "storageProvider",
            "storageKey",
            "cloudinaryPublicId",
            attempts,
            "lockedBy"
        `,
        [
            outboxId,
            claimToken,
            PROCESSING_LEASE_MS,
            STORAGE_DELETION_MAX_ATTEMPTS
        ]
    );

    return result.rows[0] ?? null;
}

export async function renewProcessingLease(
    job: ClaimedStorageJob
): Promise<boolean> {

    const result = await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET "lockedAt" = NOW()
        WHERE id = $1
          AND status = 'PROCESSING'
          AND "lockedBy" = $2
        `,
        [job.id, job.lockedBy]
    );

    return result.rowCount === 1;
}

async function maintainProcessingLease(
    job: ClaimedStorageJob,
    signal: AbortSignal
): Promise<void> {

    while (!signal.aborted) {

        try {
            await sleep(
                LEASE_RENEWAL_INTERVAL_MS,
                undefined,
                { signal }
            );
        } catch (error) {
            if (signal.aborted) {
                return;
            }

            throw error;
        }

        if (signal.aborted) {
            return;
        }

        try {
            const renewed = await renewProcessingLease(job);

            if (!renewed) {
                console.warn(
                    `Lost processing lease for job ${job.id}`
                );

                return;
            }
        } catch (error) {
            console.error(
                `Lease renewal failed for job ${job.id}:`,
                error
            );
        }
    }
}

export async function deleteStorageObject(
    job: ClaimedStorageJob
): Promise<void> {

    switch (job.storageProvider) {

        case "r2": {
            if (!job.storageKey) {
                throw new Error("Missing R2 storage key");
            }

            await audioStorage.deleteAudio(job.storageKey);
            return;
        }

        case "cloudinary": {
            if (!job.cloudinaryPublicId) {
                throw new Error("Missing Cloudinary public ID");
            }

            const result = await getCloudinary().uploader.destroy(
                job.cloudinaryPublicId,
                { resource_type: "video" }
            );

            if (
                result.result !== "ok" &&
                result.result !== "not found"
            ) {
                throw new Error(
                    `Cloudinary deletion failed: ${result.result}`
                );
            }

            return;
        }

        default:
            throw new Error(
                `Unsupported storage provider: ${job.storageProvider}`
            );
    }
}

export async function markAsCompleted(
    job: ClaimedStorageJob
): Promise<boolean> {

    const result = await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET
            status = 'COMPLETED',
            "completedAt" = NOW(),
            "lockedAt" = NULL,
            "lockedBy" = NULL,
            "lastError" = NULL
        WHERE id = $1
          AND status = 'PROCESSING'
          AND "lockedBy" = $2
        `,
        [job.id, job.lockedBy]
    );

    return result.rowCount === 1;
}

export async function markProcessingFailed(
    job: ClaimedStorageJob,
    error: unknown,
    isFinalAttempt: boolean
): Promise<boolean> {

    const errorMessage =
        error instanceof Error
            ? error.message
            : String(error);

    const nextStatus =
        isFinalAttempt ? "FAILED" : "DISPATCHED";

    const result = await pgPool.query(
        `
        UPDATE public."storageDeletionJob"
        SET
            status = $3,
            "lockedAt" = NULL,
            "lockedBy" = NULL,
            "lastError" = $4
        WHERE id = $1
          AND status = 'PROCESSING'
          AND "lockedBy" = $2
        `,
        [
            job.id,
            job.lockedBy,
            nextStatus,
            errorMessage.slice(0, 1000)
        ]
    );

    return result.rowCount === 1;
}

export async function processStorageDeletionJob(
    bullJob: Job<StorageDeletionJobData>,
    dependencies: WorkerDependencies = {
        deleteStorageObject
    }
): Promise<void> {

    const { outboxId } = bullJob.data;

    if (!Number.isSafeInteger(outboxId) || outboxId <= 0) {
        throw new Error("Invalid outbox ID");
    }

    const job = await claimStorageJob(outboxId);

    if (!job) {
        const result = await pgPool.query(
            `
            SELECT status
            FROM public."storageDeletionJob"
            WHERE id = $1
            `,
            [outboxId]
        );

        const existingJob = result.rows[0];

        if (existingJob?.status === "COMPLETED") {
            return;
        }

        throw new Error(
            `Unable to claim storage deletion job ${outboxId}`
        );
    }

    const leaseController = new AbortController();

    const leaseTask = maintainProcessingLease(
        job,
        leaseController.signal
    ).catch((error) => {
        console.error(
            `Lease maintenance failed for job ${job.id}:`,
            error
        );
    });

    try {
        try {
            await dependencies.deleteStorageObject(job);
        } catch (error) {

            const maxAttempts = bullJob.opts.attempts ?? 1;

            const isFinalAttempt =
                job.attempts >= STORAGE_DELETION_MAX_ATTEMPTS ||
                bullJob.attemptsMade + 1 >= maxAttempts;

            const updated = await markProcessingFailed(
                job,
                error,
                isFinalAttempt
            );

            if (!updated) {
                throw new Error(
                    `Lost ownership of storage deletion job ${job.id}`,
                    { cause: error }
                );
            }

            throw error;
        }

        const completed = await markAsCompleted(job);

        if (!completed) {
            throw new Error(
                `Unable to record completion of job ${job.id}`
            );
        }

    } finally {
        leaseController.abort();
        await leaseTask;
    }
}