import assert from "node:assert/strict";
import { buildApp } from "../../src/app.ts";
import { pgPool } from "../../src/config/postgres.ts";

const app = buildApp({
    closeResources: true,
});

let notifyStarted;

const requestStarted = new Promise((resolve) => {
    notifyStarted = resolve;
});

let requestCompleted = false;
let resourcesClosing = false;

app.addHook("onClose", async () => {
    resourcesClosing = true;

    assert.equal(
        requestCompleted,
        true,
        "Resources closed before request completed"
    );
});

app.get("/test/slow-request", async () => {
    console.log("[TEST] Request started");

    notifyStarted();

    await pgPool.query("SELECT pg_sleep(5)");

    assert.equal(resourcesClosing, false);

    requestCompleted = true;

    console.log("[TEST] Request completed");

    return {
        status: "completed",
    };
});

try {
    await app.listen({
        host: "127.0.0.1",
        port: 0,
    });

    const address = app.server.address();

    const responsePromise = fetch(
        `http://127.0.0.1:${address.port}/test/slow-request`
    ).then(async (response) => ({
        statusCode: response.status,
        body: await response.json(),
    }));

    await requestStarted;

    console.log("[TEST] Initiating graceful shutdown");

    const startedAt = Date.now();

    const shutdownPromise = app.close();

    const [response] = await Promise.all([
        responsePromise,
        shutdownPromise,
    ]);

    const elapsed = Date.now() - startedAt;
    assert.ok(
        elapsed < 15_000,
        `Graceful shutdown took too long: ${elapsed} ms`
    );

    assert.equal(response.statusCode, 200);

    assert.deepEqual(response.body, {
        status: "completed",
    });

    assert.equal(requestCompleted, true);
    assert.equal(resourcesClosing, true);

    console.log(`[TEST] Shutdown took ${elapsed} ms`);

    console.log(
        "[PASS] Active request completed before resource cleanup"
    );
} catch (error) {
    console.error("[FAIL]", error);

    process.exitCode = 1;

    await app.close().catch(() => {});
}