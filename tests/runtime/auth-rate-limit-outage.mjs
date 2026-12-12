import "dotenv/config";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { setTimeout as sleep } from "node:timers/promises";

import "../helpers/jwt-secret.mjs";

import authPlugin from "../../src/plugins/auth.ts";
import rateLimitPlugin from "../../src/plugins/rate-limit.ts";
import { authRoutes } from "../../src/routes/auth.ts";

const redisUrl = process.env.REDIS_URL;

assert.ok(redisUrl, "REDIS_URL is required");

const parsedUrl = new URL(redisUrl);

assert.ok(
  ["localhost", "127.0.0.1"].includes(parsedUrl.hostname)
);

assert.equal(
  parsedUrl.port,
  "6380",
  "This script requires isolated test Redis"
);

const app = Fastify({
  logger: true,
  trustProxy: false,
});

app.register(authPlugin);
app.register(rateLimitPlugin);
app.register(authRoutes);

app.get("/health", async () => ({
  status: "ok",
}));

let stopping = false;

function stop() {
  stopping = true;
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);

try {
  await app.ready();

  console.log("Rate-limit outage verification started");

  let requestNumber = 0;

  while (!stopping) {
    requestNumber++;

    const startedAt = Date.now();

    const response = await app.inject({
      method: "POST",
      url: "/auth/login",
      remoteAddress: `10.250.${Math.floor(
        requestNumber / 250
      ) % 250}.${requestNumber % 250 + 1}`,
      payload: {},
    });

    const health = await app.inject({
      method: "GET",
      url: "/health",
    });

    console.log({
      requestNumber,
      authStatus: response.statusCode,
      authBody: response.json(),
      healthStatus: health.statusCode,
      responseTimeMs: Date.now() - startedAt,
    });

    if (!stopping) {
      await sleep(2000);
    }
  }
} finally {
  await app.close();

  console.log("Verification stopped gracefully");
}