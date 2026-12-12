import assert from "node:assert/strict";
import { test } from "node:test";
import { randomInt } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import Fastify from "fastify";
import IORedis from "ioredis";

import "./helpers/jwt-secret.mjs";

import authPlugin from "../src/plugins/auth.ts";
import rateLimitPlugin from "../src/plugins/rate-limit.ts";
import { authRoutes } from "../src/routes/auth.ts";

const redisUrl = process.env.REDIS_URL;

assert.ok(redisUrl, "REDIS_URL must be configured");

const parsedUrl = new URL(redisUrl);

assert.ok(
  ["localhost", "127.0.0.1"].includes(parsedUrl.hostname),
  "Integration tests require local Redis"
);

assert.equal(
  parsedUrl.port,
  "6380",
  "Integration tests require isolated Redis on port 6380"
);

function createClientIp() {
  return `10.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}`;
}

async function createApp({ shortWindow = false } = {}) {
  const app = Fastify({
    logger: false,
    trustProxy: false,
  });

  app.register(authPlugin);
  app.register(rateLimitPlugin);
  app.register(authRoutes);

  if (shortWindow) {
    app.register(async (instance) => {
      instance.post(
        "/test/rate-limit",
        {
          config: {
            rateLimit: {
              max: 2,
              timeWindow: 1000,
            },
          },
        },
        async () => ({ ok: true })
      );
    });
  }

  app.get("/health", async () => ({
    status: "ok",
  }));

  try {
    await app.ready();
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function sendRequest(app, url, ip) {
  return app.inject({
    method: "POST",
    url,
    remoteAddress: ip,
    payload: {},
  });
}

// TEST 1
test("login allows ten requests and rejects the eleventh", async () => {
  const app = await createApp();
  const ip = createClientIp();

  try {
    for (let i = 0; i < 10; i++) {
      const response = await sendRequest(
        app,
        "/auth/login",
        ip
      );

      assert.equal(response.statusCode, 400, response.body);
    }

    const response = await sendRequest(
      app,
      "/auth/login",
      ip
    );

    assert.equal(response.statusCode, 429, response.body);
  } finally {
    await app.close();
  }
});

// TEST 2
test("registration allows five requests and rejects the sixth", async () => {
  const app = await createApp();
  const ip = createClientIp();

  try {
    for (let i = 0; i < 5; i++) {
      const response = await sendRequest(
        app,
        "/auth/register",
        ip
      );

      assert.equal(response.statusCode, 400, response.body);
    }

    const response = await sendRequest(
      app,
      "/auth/register",
      ip
    );

    assert.equal(response.statusCode, 429, response.body);
  } finally {
    await app.close();
  }
});

// TEST 3
test("different client IPs have independent rate limits", async () => {
  const app = await createApp();
  const firstIp = createClientIp();
  let secondIp = createClientIp();

  while (secondIp === firstIp) {
    secondIp = createClientIp();
  }

  try {
    for (let i = 0; i < 10; i++) {
      await sendRequest(app, "/auth/login", firstIp);
    }

    const blocked = await sendRequest(
      app,
      "/auth/login",
      firstIp
    );

    assert.equal(blocked.statusCode, 429, blocked.body);

    const allowed = await sendRequest(
      app,
      "/auth/login",
      secondIp
    );

    assert.equal(allowed.statusCode, 400, allowed.body);
  } finally {
    await app.close();
  }
});

// TEST 4
test("login and registration have independent rate limits", async () => {
  const app = await createApp();
  const ip = createClientIp();

  try {
    for (let i = 0; i < 5; i++) {
      await sendRequest(app, "/auth/register", ip);
    }

    const registration = await sendRequest(
      app,
      "/auth/register",
      ip
    );

    assert.equal(
      registration.statusCode,
      429,
      registration.body
    );

    for (let i = 0; i < 10; i++) {
      const login = await sendRequest(
        app,
        "/auth/login",
        ip
      );

      assert.equal(login.statusCode, 400, login.body);
    }

    const blockedLogin = await sendRequest(
      app,
      "/auth/login",
      ip
    );

    assert.equal(
      blockedLogin.statusCode,
      429,
      blockedLogin.body
    );
  } finally {
    await app.close();
  }
});

// TEST 5
test("concurrent login requests respect the rate limit", async () => {
  const app = await createApp();
  const ip = createClientIp();

  try {
    const responses = await Promise.all(
      Array.from({ length: 20 }, () =>
        sendRequest(app, "/auth/login", ip)
      )
    );

    const allowed = responses.filter(
      (response) => response.statusCode === 400
    );

    const blocked = responses.filter(
      (response) => response.statusCode === 429
    );

    assert.equal(allowed.length, 10);
    assert.equal(blocked.length, 10);
  } finally {
    await app.close();
  }
});

// TEST 6
test("multiple API instances share Redis rate-limit counters", async () => {
  const firstApp = await createApp();
  let secondApp;

  const ip = createClientIp();

  try {
    secondApp = await createApp();

    for (let i = 0; i < 6; i++) {
      const response = await sendRequest(
        firstApp,
        "/auth/login",
        ip
      );

      assert.equal(response.statusCode, 400, response.body);
    }

    for (let i = 0; i < 4; i++) {
      const response = await sendRequest(
        secondApp,
        "/auth/login",
        ip
      );

      assert.equal(response.statusCode, 400, response.body);
    }

    const response = await sendRequest(
      secondApp,
      "/auth/login",
      ip
    );

    assert.equal(response.statusCode, 429, response.body);
  } finally {
    if (secondApp) {
      await secondApp.close();
    }

    await firstApp.close();
  }
});

// TEST 7
test("rate-limit counters expire and requests become available again", async () => {
  const app = await createApp({
    shortWindow: true,
  });

  const ip = createClientIp();

  try {
    for (let i = 0; i < 2; i++) {
      const response = await sendRequest(
        app,
        "/test/rate-limit",
        ip
      );

      assert.equal(response.statusCode, 200, response.body);
    }

    const blocked = await sendRequest(
      app,
      "/test/rate-limit",
      ip
    );

    assert.equal(blocked.statusCode, 429, blocked.body);

    await sleep(1200);

    const allowed = await sendRequest(
      app,
      "/test/rate-limit",
      ip
    );

    assert.equal(allowed.statusCode, 200, allowed.body);
  } finally {
    await app.close();
  }
});

// TEST 8
test("health endpoint is not affected by authentication rate limits", async () => {
  const app = await createApp();
  const ip = createClientIp();

  try {
    for (let i = 0; i < 11; i++) {
      await sendRequest(app, "/auth/login", ip);
    }

    for (let i = 0; i < 20; i++) {
      const response = await app.inject({
        method: "GET",
        url: "/health",
        remoteAddress: ip,
      });

      assert.equal(response.statusCode, 200, response.body);
    }
  } finally {
    await app.close();
  }
});

// TEST 9
test("rate-limited responses include retry information", async () => {
  const app = await createApp();
  const ip = createClientIp();

  try {
    for (let i = 0; i < 10; i++) {
      await sendRequest(app, "/auth/login", ip);
    }

    const response = await sendRequest(
      app,
      "/auth/login",
      ip
    );

    assert.equal(response.statusCode, 429, response.body);

    assert.ok(
      Number(response.headers["retry-after"]) > 0
    );

    assert.equal(
      Number(response.headers["x-ratelimit-limit"]),
      10
    );

    assert.equal(
      Number(response.headers["x-ratelimit-remaining"]),
      0
    );
  } finally {
    await app.close();
  }
});

// TEST 10
test("untrusted forwarded IP headers cannot bypass rate limiting", async () => {
  const app = await createApp();
  const ip = createClientIp();

  try {
    for (let i = 0; i < 10; i++) {
      await sendRequest(app, "/auth/login", ip);
    }

    const response = await app.inject({
      method: "POST",
      url: "/auth/login",
      remoteAddress: ip,
      headers: {
        "x-forwarded-for": createClientIp(),
      },
      payload: {},
    });

    assert.equal(response.statusCode, 429, response.body);
  } finally {
    await app.close();
  }
});

// TEST 11
test("rate-limit counters are stored in Redis with expiration", async () => {
  const app = await createApp();
  const redis = new IORedis(redisUrl);
  const ip = createClientIp();

  try {
    const response = await sendRequest(
      app,
      "/auth/login",
      ip
    );

    assert.equal(response.statusCode, 400, response.body);

    const keys = [];

    let cursor = "0";

    do {
      const [nextCursor, batch] = await redis.scan(
        cursor,
        "MATCH",
        `voca:rate-limit:*${ip}*`,
        "COUNT",
        100
      );

      keys.push(...batch);
      cursor = nextCursor;
    } while (cursor !== "0");

    assert.ok(
      keys.length > 0,
      "Expected rate-limit counter in Redis"
    );

    for (const key of keys) {
      const ttl = await redis.pttl(key);

      assert.ok(ttl > 0);
      assert.ok(ttl <= 60_000);
    }
  } finally {
    redis.disconnect();
    await app.close();
  }
});