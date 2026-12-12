import { Queue } from "bullmq";
import { redisPublisherConnection } from "../config/redis.js";
import {
    STORAGE_DELETION_MAX_ATTEMPTS
} from "../config/storage-deletion.js";

export const STORAGE_DELETION_QUEUE = "storage-deletion";

export interface StorageDeletionJobData {
  outboxId: number;
}


// Queue Intialization - creates a BullMQ Queue instance connected to Redis.
export const storageDeletionQueue =
  new Queue<StorageDeletionJobData>(
    STORAGE_DELETION_QUEUE,
    {
      connection: redisPublisherConnection,
      defaultJobOptions: {
        attempts: STORAGE_DELETION_MAX_ATTEMPTS,
        backoff: {
          type: "exponential",
          delay: 5000,
        },
        removeOnComplete: {
          age: 7 * 24 * 60 * 60, // 7 days
          count: 10000, // 10000 job retention
        },
        removeOnFail: false,
      },
    }
  );

  storageDeletionQueue.on("error", (error) => {
    console.error("[Storage Deletion Queue]", error);
  });