
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";
import authPlugin from "../src/plugins/auth.ts";
import { reportRoutes } from "../src/routes/report.ts";
import { db } from "../src/prisma/db.ts";

process.env.JWT_SECRET ??= "report-test-secret";

const originalOrm = Object.getOwnPropertyDescriptor(db, "orm");

afterEach(() => {
    if (originalOrm) {
        Object.defineProperty(db, "orm", originalOrm);
    } else {
        delete db.orm;
    }
});

async function createApp() {
    const app = Fastify({ logger: false });
    app.register(authPlugin);
    app.register(reportRoutes);
    await app.ready();
    return app;
}

async function createAuthenticatedApp(userId = 7) {
    const app = await createApp();

    const token = app.jwt.sign({
        userId,
        username: "test-user",
    });

    return { app, token };
}

function stubReportCreation(post) {
    const created = [];

    Object.defineProperty(db, "orm", {
        configurable: true,
        writable: true,
        value: {
            public: {
                Post: {
                    select() {
                        return this;
                    },
                    where() {
                        return this;
                    },
                    async first() {
                        return post;
                    },
                },
                Report: {
                    async create(data) {
                        created.push(data);

                        return {
                            id: 1,
                            ...data,
                        };
                    },
                },
            },
        },
    });

    return created;
}


function stubReportStatusUpdate({
    user,
    report,
}) {
    const updates = [];
    const moderationActions = [];
    let reportReadCount = 0;

    Object.defineProperty(db, "orm", {
        configurable: true,
        writable: true,
        value: {
            public: {
                User: {
                    select() {
                        return this;
                    },
                    where() {
                        return this;
                    },
                    async first() {
                        return user;
                    },
                },

                Report: {
                    select() {
                        return this;
                    },
                    where() {
                        return this;
                    },
                    async first() {
                        reportReadCount++;

                        if (reportReadCount === 1) {
                            return report;
                        }

                        return {
                            ...report,
                            status: updates[0]?.status ?? report.status,
                        };
                    },
                    async update(data) {
                        updates.push(data);
                        return 1;
                    },
                },

                ModerationAction: {
                    async create(data) {
                        moderationActions.push(data);

                        return {
                            id: 1,
                            ...data,
                        };
                    },
                },
            },
        },
    });

    return {
        updates,
        moderationActions,
    };
}

function stubReportAccess(report) {
    const deleted = [];

    Object.defineProperty(db, "orm", {
        configurable: true,
        writable: true,
        value: {
            public: {
                Report: {
                    select() {
                        return this;
                    },
                    where() {
                        return this;
                    },
                    async first() {
                        return report;
                    },
                    async delete() {
                        deleted.push(true);
                        return 1;
                    },
                },
            },
        },
    });

    return deleted;
}


// Authentication tests

test("report creation requires authentication", async () => {
    const app = await createApp();

    try {
        const response = await app.inject({
            method: "POST",
            url: "/reports",
            payload: {
                postId: 1,
                reason: "Inappropriate content",
            },
        });

        assert.equal(response.statusCode, 401);
    } finally {
        await app.close();
    }
});

// Report creation tests

test("allows reporting ordinary public posts", async () => {
    const created = stubReportCreation({
        id: 1,
        status: "published",
        visibility: "public",
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "POST",
            url: "/reports",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
                postId: 1,
                reason: "Inappropriate content",
            },
        });

        assert.equal(response.statusCode, 201, response.body);
        assert.equal(created.length, 1);
        assert.equal(created[0].postId, 1);
        assert.equal(created[0].userId, 7);
        assert.equal(created[0].reason, "Inappropriate content");
        assert.equal(created[0].status, "pending");
    } finally {
        await app.close();
    }
});

test("allows reporting anonymous public posts", async () => {
    const created = stubReportCreation({
        id: 1,
        status: "published",
        visibility: "public",
         isAnonymous: true,
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "POST",
            url: "/reports",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
                postId: 1,
                reason: "Abusive content",
            },
        });

        assert.equal(response.statusCode, 201, response.body);
        assert.equal(created.length, 1);
        assert.equal(created[0].userId, 7);
        assert.equal(created[0].postId, 1);
    } finally {
        await app.close();
    }
});

test("rejects reports for private or unpublished posts", async () => {
    const unavailablePosts = [
        {
            id: 1,
            status: "published",
            visibility: "private",
        },
        {
            id: 2,
            status: "unpublished",
            visibility: "public",
        },
    ];

    for (const post of unavailablePosts) {
        const created = stubReportCreation(post);
        const { app, token } = await createAuthenticatedApp();

        try {
            const response = await app.inject({
                method: "POST",
                url: "/reports",
                headers: {
                    authorization: `Bearer ${token}`,
                },
                payload: {
                    postId: post.id,
                    reason: "Inappropriate content",
                },
            });

            assert.equal(response.statusCode, 404);
            assert.equal(created.length, 0);
        } finally {
            await app.close();
        }
    }
});

test("rejects reports for nonexistent posts", async () => {
    const created = stubReportCreation(null);
    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "POST",
            url: "/reports",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
                postId: 999,
                reason: "Inappropriate content",
            },
        });

        assert.equal(response.statusCode, 404);
        assert.equal(response.json().error, "Post Not Found");
        assert.equal(created.length, 0);
    } finally {
        await app.close();
    }
});

test("rejects invalid report input", async () => {
    const invalidPayloads = [
        { postId: 0, reason: "Spam" },
        { postId: -1, reason: "Spam" },
        { postId: 1.5, reason: "Spam" },
        { postId: 1, reason: "" },
        { postId: 1, reason: "   " },
        { postId: 1, reason: 123 },
    ];

    for (const payload of invalidPayloads) {
        const { app, token } = await createAuthenticatedApp();

        try {
            const response = await app.inject({
                method: "POST",
                url: "/reports",
                headers: {
                    authorization: `Bearer ${token}`,
                },
                payload,
            });

            assert.equal(response.statusCode, 400);
        } finally {
            await app.close();
        }
    }
});


test("ordinary users cannot update report status", async () => {
    stubReportStatusUpdate({
        user: {
            id: 7,
            role: "USER",
        },
        report: {
            id: 1,
            postId: 5,
            userId: 8,
            reason: "Inappropriate content",
            status: "pending",
        },
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "PATCH",
            url: "/reports/1",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
                status: "reviewed",
            },
        });

        assert.equal(response.statusCode, 403);
        assert.equal(
            response.json().message,
            "Moderator permissions required"
        );
    } finally {
        await app.close();
    }
});

test("moderators can update report status and create moderation actions", async () => {
    const { updates, moderationActions } =
        stubReportStatusUpdate({
            user: {
                id: 7,
                role: "MODERATOR",
            },
            report: {
                id: 1,
                postId: 5,
                userId: 8,
                reason: "Inappropriate content",
                status: "pending",
            },
        });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "PATCH",
            url: "/reports/1",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
                status: "reviewed",
            },
        });

        assert.equal(response.statusCode, 200, response.body);
        assert.equal(response.json().status, "reviewed");

        assert.equal(updates.length, 1);
        assert.deepEqual(updates[0], {
            status: "reviewed",
        });

        assert.equal(moderationActions.length, 1);
        assert.deepEqual(moderationActions[0], {
            reportId: 1,
            moderatorId: 7,
            action: "Status changed from pending to reviewed",
        });
    } finally {
        await app.close();
    }
});

test("rejects invalid report status transitions", async () => {
    const { updates, moderationActions } =
        stubReportStatusUpdate({
            user: {
                id: 7,
                role: "MODERATOR",
            },
            report: {
                id: 1,
                postId: 5,
                userId: 8,
                reason: "Inappropriate content",
                status: "reviewed",
            },
        });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "PATCH",
            url: "/reports/1",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
                status: "pending",
            },
        });

        assert.equal(response.statusCode, 409);
        assert.equal(
            response.json().error,
            "Invalid report status transition"
        );

        assert.equal(updates.length, 0);
        assert.equal(moderationActions.length, 0);
    } finally {
        await app.close();
    }
});

test("users can fetch their own report", async () => {
    stubReportAccess({
        id: 1,
        postId: 5,
        userId: 7,
        reason: "Inappropriate content",
        status: "pending",
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "GET",
            url: "/reports/1",
            headers: {
                authorization: `Bearer ${token}`,
            },
        });

        assert.equal(response.statusCode, 200);
        assert.equal(response.json().userId, 7);
    } finally {
        await app.close();
    }
});

test("users cannot fetch another user's report", async () => {
    stubReportAccess({
        id: 1,
        postId: 5,
        userId: 8,
        reason: "Inappropriate content",
        status: "pending",
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "GET",
            url: "/reports/1",
            headers: {
                authorization: `Bearer ${token}`,
            },
        });

        assert.equal(response.statusCode, 403);
        assert.equal(response.json().error, "Forbidden");
    } finally {
        await app.close();
    }
});

test("users can delete their own report", async () => {
    const deleted = stubReportAccess({
        id: 1,
        postId: 5,
        userId: 7,
        reason: "Inappropriate content",
        status: "pending",
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "DELETE",
            url: "/reports/1",
            headers: {
                authorization: `Bearer ${token}`,
            },
        });

        assert.equal(response.statusCode, 204);
        assert.equal(deleted.length, 1);
    } finally {
        await app.close();
    }
});

test("users cannot delete another user's report", async () => {
    const deleted = stubReportAccess({
        id: 1,
        postId: 5,
        userId: 8,
        reason: "Inappropriate content",
        status: "pending",
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "DELETE",
            url: "/reports/1",
            headers: {
                authorization: `Bearer ${token}`,
            },
        });

        assert.equal(response.statusCode, 403);
        assert.equal(response.json().error, "Forbidden");
        assert.equal(deleted.length, 0);
    } finally {
        await app.close();
    }
});

test("returns 404 when fetching or deleting a nonexistent report", async () => {
    stubReportAccess(null);

    const { app, token } = await createAuthenticatedApp();

    try {
        const headers = {
            authorization: `Bearer ${token}`,
        };

        const getResponse = await app.inject({
            method: "GET",
            url: "/reports/999",
            headers,
        });

        assert.equal(getResponse.statusCode, 404);

        const deleteResponse = await app.inject({
            method: "DELETE",
            url: "/reports/999",
            headers,
        });

        assert.equal(deleteResponse.statusCode, 404);
    } finally {
        await app.close();
    }
});

test("report read, update, and delete require authentication", async () => {
    const app = await createApp();

    try {
        for (const method of ["GET", "PATCH", "DELETE"]) {
            const response = await app.inject({
                method,
                url: "/reports/1",
                payload: method === "PATCH"
                    ? { status: "reviewed" }
                    : undefined,
            });

            assert.equal(response.statusCode, 401);
        }
    } finally {
        await app.close();
    }
});

test("report routes reject invalid IDs for GET, PATCH, and DELETE", async () => {
    const app = await createApp();

    stubReportStatusUpdate({
        user: { id: 7, role: "MODERATOR" },
        report: null,
    });

    const token = app.jwt.sign({
        userId: 7,
        username: "test-user",
    });

    try {
        const invalidIds = ["abc", "0", "-1", "1.5"];

        for (const id of invalidIds) {
            for (const method of ["GET", "PATCH", "DELETE"]) {
                const response = await app.inject({
                    method,
                    url: `/reports/${id}`,
                    headers: {
                        authorization: `Bearer ${token}`,
                    },
                    payload: method === "PATCH"
                        ? { status: "reviewed" }
                        : undefined,
                });

                assert.equal(
                    response.statusCode,
                    400,
                    `${method} /reports/${id} should return 400`
                );
            }
        }
    } finally {
        await app.close();
    }
});

test("rejects invalid report status values", async () => {
    stubReportStatusUpdate({
        user: { id: 7, role: "MODERATOR" },
        report: {
            id: 1,
            postId: 5,
            userId: 8,
            reason: "Inappropriate content",
            status: "pending",
        },
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const invalidStatuses = ["invalid", "", 123, null];

        for (const status of invalidStatuses) {
            const response = await app.inject({
                method: "PATCH",
                url: "/reports/1",
                headers: { authorization: `Bearer ${token}` },
                payload: { status },
            });

            assert.equal(response.statusCode, 400);
        }
    } finally {
        await app.close();
    }
});

test("returns 404 when a moderator updates a nonexistent report", async () => {
    stubReportStatusUpdate({
        user: { id: 7, role: "MODERATOR" },
        report: null,
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "PATCH",
            url: "/reports/999",
            headers: { authorization: `Bearer ${token}` },
            payload: { status: "reviewed" },
        });

        assert.equal(response.statusCode, 404);
    } finally {
        await app.close();
    }
});