import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";

import { healthRoutes } from "../src/routes/health.ts";
import { pgPool } from "../src/config/postgres.ts";

async function createApp(
    t,
    {
        postgresUp = true,
        redisUp = true,
        queryFails = false,
        rollbackFails = false,
    } = {}
) {
    const originalConnect = pgPool.connect;

    const calls = {
        postgres: 0,
        redis: 0,
        queries: [],
        releases: [],
    };

    pgPool.connect = async () => {
        calls.postgres++;

        if (!postgresUp) {
            throw new Error("PostgreSQL unavailable");
        }

        return {
            async query(sql) {
                calls.queries.push(sql);

                if (queryFails && sql === "SELECT 1") {
                    throw new Error("Query failed");
                }

                if (rollbackFails && sql === "ROLLBACK") {
                    throw new Error("Rollback failed");
                }

                return {
                    rows: [{ "?column?": 1 }],
                };
            },

            release(destroy) {
                calls.releases.push(destroy);
            },
        };
    };

    const app = Fastify({
        logger: false,
    });

    t.after(async () => {
        pgPool.connect = originalConnect;
        await app.close();
    });

    app.decorate("checkRedisReadiness", async () => {
        calls.redis++;
        return redisUp;
    });

    app.register(healthRoutes);

    await app.ready();

    return { app, calls };
}

test("liveness does not check dependencies", async (t) => {
    const { app, calls } = await createApp(t, {
        postgresUp: false,
        redisUp: false,
    });

    const response = await app.inject({
        method: "GET",
        url: "/health",
    });

    assert.equal(response.statusCode, 200);

    assert.deepEqual(response.json(), {
        status: "ok",
    });

    assert.equal(calls.postgres, 0);
    assert.equal(calls.redis, 0);
});

test("readiness succeeds when both dependencies are healthy", async (t) => {
    const { app, calls } = await createApp(t);

    const response = await app.inject({
        method: "GET",
        url: "/ready",
    });

    assert.equal(response.statusCode, 200);

    assert.deepEqual(response.json(), {
        status: "ready",
        checks: {
            postgres: "up",
            redis: "up",
        },
    });

    assert.equal(calls.postgres, 1);
    assert.equal(calls.redis, 1);

    assert.deepEqual(calls.queries, [
        "BEGIN",
        "SET LOCAL statement_timeout = '2000ms'",
        "SELECT 1",
        "COMMIT",
    ]);

    assert.equal(calls.releases.length, 1);
});

test("readiness fails when PostgreSQL is unavailable", async (t) => {
    const { app } = await createApp(t, {
        postgresUp: false,
    });

    const response = await app.inject({
        method: "GET",
        url: "/ready",
    });

    assert.equal(response.statusCode, 503);

    assert.deepEqual(response.json(), {
        status: "not_ready",
        checks: {
            postgres: "down",
            redis: "up",
        },
    });
});

test("readiness fails when Redis is unavailable", async (t) => {
    const { app } = await createApp(t, {
        redisUp: false,
    });

    const response = await app.inject({
        method: "GET",
        url: "/ready",
    });

    assert.equal(response.statusCode, 503);

    assert.deepEqual(response.json(), {
        status: "not_ready",
        checks: {
            postgres: "up",
            redis: "down",
        },
    });
});

test("readiness fails when both dependencies are unavailable", async (t) => {
    const { app } = await createApp(t, {
        postgresUp: false,
        redisUp: false,
    });

    const response = await app.inject({
        method: "GET",
        url: "/ready",
    });

    assert.equal(response.statusCode, 503);

    assert.deepEqual(response.json(), {
        status: "not_ready",
        checks: {
            postgres: "down",
            redis: "down",
        },
    });
});

test("failed PostgreSQL query triggers rollback and release", async (t) => {
    const { app, calls } = await createApp(t, {
        queryFails: true,
    });

    const response = await app.inject({
        method: "GET",
        url: "/ready",
    });

    assert.equal(response.statusCode, 503);
    assert.equal(response.json().checks.postgres, "down");

    assert.deepEqual(calls.queries, [
        "BEGIN",
        "SET LOCAL statement_timeout = '2000ms'",
        "SELECT 1",
        "ROLLBACK",
    ]);

    assert.deepEqual(calls.releases, [undefined]);
});

test("failed rollback discards the PostgreSQL connection", async (t) => {
    const { app, calls } = await createApp(t, {
        queryFails: true,
        rollbackFails: true,
    });

    const response = await app.inject({
        method: "GET",
        url: "/ready",
    });

    assert.equal(response.statusCode, 503);
    assert.equal(response.json().checks.postgres, "down");

    assert.ok(calls.queries.includes("ROLLBACK"));

    assert.deepEqual(calls.releases, [true]);
});