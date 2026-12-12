import "dotenv/config";
import IORedis from "ioredis";

const redisUrl = process.env.REDIS_URL;

if (!redisUrl) {
  throw new Error("Missing REDIS_URL in environment configuration.");
}

export const redisConnection = new IORedis(redisUrl, {
  maxRetriesPerRequest: null, // Allows pending Redis commands to keep waiting across connection failures without a fixed retry limit
  enableReadyCheck: true, // Checks whether Redis is ready to process commands before marking the connection ready
});

export const redisPublisherConnection = new IORedis(redisUrl, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    enableReadyCheck: true,
    connectTimeout: 5000,
    commandTimeout: 5000,
});

redisConnection.on("error", (error) => {
    console.error("[Redis Worker]", error);
});

redisPublisherConnection.on("error", (error) => {
    console.error("[Redis Publisher]", error);
});

redisConnection.on("ready", () => {
    console.log("[Redis Worker] Connection ready");
});

redisPublisherConnection.on("ready", () => {
    console.log("[Redis Publisher] Connection ready");
});