import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";

import errorHandlerPlugin from "../src/plugins/error-handler.ts";

async function createApp(t, handler) {
    const app = Fastify({
        logger: false,
    });

    t.after(async () => {
        await app.close();
    });

    app.register(errorHandlerPlugin);

    app.get("/test", handler);

    await app.ready();

    return app;
}

test("unexpected errors return sanitized HTTP 500", async (t) => {
    const app = await createApp(t, async () => {
        throw new Error("Internal database connection details");
    });

    const response = await app.inject({
        method: "GET",
        url: "/test",
    });

    assert.equal(response.statusCode, 500);

    assert.deepEqual(response.json(), {
        statusCode: 500,
        error: "Internal Server Error",
        message: "An unexpected error occurred",
    });

    assert.ok(
        !response.body.includes("Internal database")
    );
});

test("client errors preserve HTTP 400", async (t) => {
    const app = await createApp(t, async () => {
        throw Object.assign(
            new Error("Invalid input"),
            { statusCode: 400 }
        );
    });

    const response = await app.inject({
        method: "GET",
        url: "/test",
    });

    assert.equal(response.statusCode, 400);
    assert.equal(response.json().message, "Invalid input");
});

test("authentication errors preserve HTTP 401", async (t) => {
    const app = await createApp(t, async () => {
        throw Object.assign(
            new Error("Unauthorized"),
            { statusCode: 401 }
        );
    });

    const response = await app.inject({
        method: "GET",
        url: "/test",
    });

    assert.equal(response.statusCode, 401);
});

test("rate-limit errors preserve HTTP 429", async (t) => {
    const app = await createApp(t, async () => {
        throw Object.assign(
            new Error("Too many requests"),
            { statusCode: 429 }
        );
    });

    const response = await app.inject({
        method: "GET",
        url: "/test",
    });

    assert.equal(response.statusCode, 429);
});

test("service unavailable errors are sanitized", async (t) => {
    const app = await createApp(t, async () => {
        throw Object.assign(
            new Error("Private dependency connection details"),
            { statusCode: 503 }
        );
    });

    const response = await app.inject({
        method: "GET",
        url: "/test",
    });

    assert.equal(response.statusCode, 503);

    assert.deepEqual(response.json(), {
        statusCode: 503,
        error: "Service Unavailable",
        message: "Service temporarily unavailable",
    });
});

test("other server errors are normalized to HTTP 500", async (t) => {
    const app = await createApp(t, async () => {
        throw Object.assign(
            new Error("Internal upstream failure"),
            { statusCode: 502 }
        );
    });

    const response = await app.inject({
        method: "GET",
        url: "/test",
    });

    assert.equal(response.statusCode, 500);
    assert.equal(
        response.json().message,
        "An unexpected error occurred"
    );
});

test("invalid error status codes fall back to HTTP 500", async (t) => {
    const app = await createApp(t, async () => {
        throw Object.assign(
            new Error("Unexpected failure"),
            { statusCode: 999 }
        );
    });

    const response = await app.inject({
        method: "GET",
        url: "/test",
    });

    assert.equal(response.statusCode, 500);
});

test("successful responses remain unchanged", async (t) => {
    const app = await createApp(t, async () => ({
        status: "ok",
    }));

    const response = await app.inject({
        method: "GET",
        url: "/test",
    });

    assert.equal(response.statusCode, 200);

    assert.deepEqual(response.json(), {
        status: "ok",
    });
});

test("explicit error responses remain unchanged", async (t) => {
    const app = await createApp(t, async (_request, reply) => {
        return reply.code(409).send({
            error: "Resource already exists",
        });
    });

    const response = await app.inject({
        method: "GET",
        url: "/test",
    });

    assert.equal(response.statusCode, 409);

    assert.deepEqual(response.json(), {
        error: "Resource already exists",
    });
});