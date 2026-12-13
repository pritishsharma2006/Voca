
import "dotenv/config";
import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";

assert.ok(process.env.DATABASE_URL);

const databaseUrl = new URL(process.env.DATABASE_URL);

assert.equal(databaseUrl.pathname, "/voca_outbox_test");

assert.ok(
    ["localhost", "127.0.0.1"].includes(databaseUrl.hostname),
    "Refusing to run against a non-local database"
);

import "./helpers/jwt-secret.mjs";

const { pgPool } = await import("../src/config/postgres.ts");
const { db } = await import("../src/prisma/db.ts");

const {
    updateReportStatus,
    deleteReport,
} = await import("../src/data/report.ts");

const { default: authPlugin } =
    await import("../src/plugins/auth.ts");

const { reportRoutes } =
    await import("../src/routes/report.ts");

const { moderationActionRoutes } =
    await import("../src/routes/moderationAction.ts");

const suffix = randomUUID().replaceAll("-", "").slice(0, 12);

const app = Fastify({ logger: false });

const users = [];
const reports = [];

let reporter;
let moderator;
let audio;
let post;

let reporterHeaders;
let moderatorHeaders;

async function createUser(label, role) {
    const user = await db.orm.public.User.create({
        username: `${label}_${suffix}`,
        email: `${label}_${suffix}@voca.test`,
        password: "integration-test-only",
        role,
        updatedAt: new Date().toISOString(),
    });

    users.push(user.id);

    return user;
}

async function createReport(status = "pending") {
    const report = await db.orm.public.Report.create({
        postId: post.id,
        userId: reporter.id,
        reason: "Integration test report",
        status,
        updatedAt: new Date().toISOString(),
    });

    reports.push(report.id);

    return report;
}

async function getReport(id) {
    const result = await pgPool.query(
        `SELECT id, status, "updatedAt"
         FROM public.report
         WHERE id = $1`,
        [id]
    );

    return result.rows[0] ?? null;
}

async function getActions(reportId) {
    const result = await pgPool.query(
        `SELECT id, "reportId", "moderatorId", action
         FROM public."moderationAction"
         WHERE "reportId" = $1
         ORDER BY id`,
        [reportId]
    );

    return result.rows;
}

function updateRequest(reportId, status) {
    return app.inject({
        method: "PATCH",
        url: `/reports/${reportId}`,
        headers: moderatorHeaders,
        payload: { status },
    });
}

function deleteRequest(reportId) {
    return app.inject({
        method: "DELETE",
        url: `/reports/${reportId}`,
        headers: reporterHeaders,
    });
}

function actionRequest(reportId) {
    return app.inject({
        method: "POST",
        url: "/moderation-actions",
        headers: moderatorHeaders,
        payload: {
            reportId,
            action: "Manual moderation action",
        },
    });
}

before(async () => {
    reporter = await createUser("reporter", "USER");
    moderator = await createUser("moderator", "MODERATOR");

    audio = await db.orm.public.Audio.create({
        audioRef: "https://example.com/integration.mp3",
        cloudinaryPublicId: `report_test_${suffix}`,
        length: 30,
        userId: reporter.id,
    });

    post = await db.orm.public.Post.create({
        userId: reporter.id,
        audioId: audio.id,
        status: "published",
        visibility: "public",
        updatedAt: new Date().toISOString(),
    });

    app.register(authPlugin);
    app.register(reportRoutes);
    app.register(moderationActionRoutes);

    await app.ready();

    reporterHeaders = {
        authorization: `Bearer ${app.jwt.sign({
            userId: reporter.id,
            username: reporter.username,
        })}`,
    };

    moderatorHeaders = {
        authorization: `Bearer ${app.jwt.sign({
            userId: moderator.id,
            username: moderator.username,
        })}`,
    };
});

after(async () => {
    try {
        await app.close();
    } finally {
        try {
            await pgPool.query(
                `DELETE FROM public."moderationAction"
                 WHERE "reportId" = ANY($1::int[])`,
                [reports]
            );

            await pgPool.query(
                `DELETE FROM public.report
                 WHERE id = ANY($1::int[])`,
                [reports]
            );

            if (post) {
                await pgPool.query(
                    `DELETE FROM public.post WHERE id = $1`,
                    [post.id]
                );
            }

            if (audio) {
                await pgPool.query(
                    `DELETE FROM public.audio WHERE id = $1`,
                    [audio.id]
                );
            }

            await pgPool.query(
                `DELETE FROM public."user"
                 WHERE id = ANY($1::int[])`,
                [users]
            );
        } finally {
            await pgPool.end();
        }
    }
});


// TEST 1 — Atomic successful update

test("status update and moderation action are committed together", async () => {
    const report = await createReport();

    const response = await updateRequest(
        report.id,
        "reviewed"
    );

    assert.equal(response.statusCode, 200, response.body);

    const saved = await getReport(report.id);
    const actions = await getActions(report.id);

    assert.equal(saved.status, "reviewed");
    assert.equal(actions.length, 1);
    assert.equal(actions[0].moderatorId, moderator.id);

    assert.equal(
        actions[0].action,
        "Status changed from pending to reviewed"
    );
});


// TEST 2 — Actual PostgreSQL rollback

test("failed moderation action insertion rolls back report status", async () => {
    const report = await createReport();
    const original = await getReport(report.id);

    const missingModeratorId = -1;

    const existing = await pgPool.query(
        `SELECT id FROM public."user" WHERE id = $1`,
        [missingModeratorId]
    );

    assert.equal(existing.rows.length, 0);

    await assert.rejects(
        updateReportStatus(
            report.id,
            missingModeratorId,
            "reviewed"
        ),
        (error) => {
            assert.equal(error.code, "23503");

            assert.equal(
                error.constraint,
                "moderationAction_moderatorId_fkey"
            );

            return true;
        }
    );

    const saved = await getReport(report.id);
    const actions = await getActions(report.id);

    assert.equal(saved.status, "pending");
    assert.deepEqual(saved.updatedAt, original.updatedAt);
    assert.equal(actions.length, 0);
});


// TEST 3 — Concurrent status updates

test("concurrent identical status updates create only one action", async () => {
    const report = await createReport();

    const responses = await Promise.all([
        updateRequest(report.id, "reviewed"),
        updateRequest(report.id, "reviewed"),
    ]);

    const codes = responses
        .map((response) => response.statusCode)
        .sort((a, b) => a - b);

    assert.deepEqual(
        codes,
        [200, 409],
        responses.map((r) => r.body).join("\n")
    );

    const saved = await getReport(report.id);
    const actions = await getActions(report.id);

    assert.equal(saved.status, "reviewed");
    assert.equal(actions.length, 1);
});


// TEST 4 — Invalid transition

test("invalid status transition leaves database unchanged", async () => {
    const report = await createReport("resolved");
    const original = await getReport(report.id);

    const response = await updateRequest(
        report.id,
        "reviewed"
    );

    assert.equal(response.statusCode, 409, response.body);

    const saved = await getReport(report.id);
    const actions = await getActions(report.id);

    assert.deepEqual(saved, original);
    assert.equal(actions.length, 0);
});


// TEST 5 — Concurrent deletion and status update

test("concurrent report deletion and moderation remain consistent", async () => {
    const report = await createReport();

    const [updated, deleted] = await Promise.all([
        updateRequest(report.id, "reviewed"),
        deleteRequest(report.id),
    ]);

    const saved = await getReport(report.id);
    const actions = await getActions(report.id);

    if (updated.statusCode === 200) {
        assert.equal(deleted.statusCode, 409, deleted.body);
        assert.equal(saved.status, "reviewed");
        assert.equal(actions.length, 1);
    } else {
        assert.equal(updated.statusCode, 404, updated.body);
        assert.equal(deleted.statusCode, 204, deleted.body);
        assert.equal(saved, null);
        assert.equal(actions.length, 0);
    }
});


// TEST 6 — Pending report deletion

test("pending report without moderation actions can be deleted", async () => {
    const report = await createReport();

    const response = await deleteRequest(report.id);

    assert.equal(response.statusCode, 204, response.body);
    assert.equal(await getReport(report.id), null);
});


// TESTS 7 AND 8 — Moderated report deletion

for (const status of ["reviewed", "resolved"]) {
    test(`${status} report cannot be deleted`, async () => {
        const report = await createReport(status);

        const response = await deleteRequest(report.id);

        assert.equal(response.statusCode, 409, response.body);

        const saved = await getReport(report.id);

        assert.equal(saved.status, status);
    });
}


// TEST 9 — Pending report with moderation action

test("pending report with moderation actions cannot be deleted", async () => {
    const report = await createReport();

    const action = await actionRequest(report.id);

    assert.equal(action.statusCode, 201, action.body);

    const response = await deleteRequest(report.id);

    assert.equal(response.statusCode, 409, response.body);

    assert.ok(await getReport(report.id));

    assert.equal(
        (await getActions(report.id)).length,
        1
    );
});


// TEST 10 — Concurrent action creation and deletion

test("concurrent moderation action creation and report deletion leave no orphan records", async () => {
    const report = await createReport();

    const [created, deleted] = await Promise.all([
        actionRequest(report.id),
        deleteRequest(report.id),
    ]);

    const saved = await getReport(report.id);
    const actions = await getActions(report.id);

    if (created.statusCode === 201) {
        assert.equal(deleted.statusCode, 409, deleted.body);
        assert.ok(saved);
        assert.equal(actions.length, 1);
    } else {
        assert.equal(created.statusCode, 404, created.body);
        assert.equal(deleted.statusCode, 204, deleted.body);
        assert.equal(saved, null);
        assert.equal(actions.length, 0);
    }
});


// TEST 11 — Concurrent report deletion

test("concurrent deletion of the same report succeeds only once", async () => {
    const report = await createReport();

    const responses = await Promise.all([
        deleteRequest(report.id),
        deleteRequest(report.id),
    ]);

    const codes = responses
        .map((response) => response.statusCode)
        .sort((a, b) => a - b);

    assert.deepEqual(
        codes,
        [204, 404],
        responses.map((r) => r.body).join("\n")
    );

    assert.equal(await getReport(report.id), null);
});


// TEST 12 — Ownership enforcement at database layer

test("another user cannot delete the reporter's report", async () => {
    const report = await createReport();

    const result = await deleteReport(
        report.id,
        moderator.id
    );

    assert.equal(result, "FORBIDDEN");
    assert.ok(await getReport(report.id));
});

test("rejects missing and malformed moderation action bodies", async () => {
    for (const payload of [undefined, [], "null"]) {
        const response = await app.inject({
            method: "POST",
            url: "/moderation-actions",
            headers: {
                ...moderatorHeaders,
                ...(payload === "null"
                    ? { "content-type": "application/json" }
                    : {}),
            },
            payload,
        });

        assert.equal(response.statusCode, 400, response.body);
    }
});

test("rejects moderation actions exceeding 500 characters", async () => {
    const report = await createReport();

    const response = await app.inject({
        method: "POST",
        url: "/moderation-actions",
        headers: moderatorHeaders,
        payload: {
            reportId: report.id,
            action: "a".repeat(501),
        },
    });

    assert.equal(response.statusCode, 400, response.body);

    assert.equal(
        (await getActions(report.id)).length,
        0
    );
});