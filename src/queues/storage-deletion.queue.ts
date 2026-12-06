import { Queue } from "bullmq";
import { redisConnection } from "../config/redis.js";

export const STORAGE_DELETION_QUEUE = "storage-deletion";

export interface StorageDeletionJobData {
  outboxId: number;
}

export const storageDeletionQueue =
  new Queue<StorageDeletionJobData>(
    STORAGE_DELETION_QUEUE,
    {
      connection: redisConnection,
      defaultJobOptions: {
        attempts: 8,
        backoff: {
          type: "exponential",
          delay: 5000,
        },
        removeOnComplete: {
          age: 7 * 24 * 60 * 60,
          count: 10000,
        },
        removeOnFail: false,
      },
    }
  );