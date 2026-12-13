import assert from "node:assert/strict";
import { beforeEach, afterEach, test } from "node:test";
import Fastify from "fastify";

import authPlugin from "../src/plugins/auth.ts";
import { commentRoutes } from "../src/routes/comment.ts";
import { db } from "../src/prisma/db.ts";
import { pgPool } from "../src/config/postgres.ts";

import "./helpers/jwt-secret.mjs";

const originalOrm = Object.getOwnPropertyDescriptor(db, "orm");
const originalQuery = pgPool.query;

beforeEach(() => {
    pgPool.query = async () => {
        assert.fail("Unexpected PostgreSQL query");
    };
});

afterEach(() => {
    pgPool.query = originalQuery;

    if (originalOrm) {
        Object.defineProperty(db, "orm", originalOrm);
    } else {
        delete db.orm;
    }
});

async function createApp(t) {
    const app = Fastify({ logger: false });

    t.after(async () => {
        await app.close();
    });

    app.register(authPlugin);
    app.register(commentRoutes);

    await app.ready();

    return app;
}

async function createAuthenticatedApp(t, userId = 7) {
    const app = await createApp(t);

    const token = app.jwt.sign({
        userId,
        username: "test-user",
    });

    return { app, token };
}

function authHeaders(token) {
    return {
        authorization: `Bearer ${token}`,
    };
}

function stubCommentCreation(post) {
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

                Comment: {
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

function stubCommentRecords(
    comment,
    post = {
        id: comment?.postId,
        status: "published",
        visibility: "public",
        isAnonymous: false,
    }
) {
    const updated = [];
    const deleted = [];
    const queries = [];

    let currentComment = comment ? { ...comment } : null;

    // ORM mocks remain necessary for PATCH and DELETE.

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

                Comment: {
                    select() {
                        return this;
                    },

                    where() {
                        return this;
                    },

                    async first() {
                        return currentComment;
                    },

                    async update(data) {
                        updated.push(data);

                        if (currentComment) {
                            currentComment = {
                                ...currentComment,
                                ...data,
                            };
                        }

                        return 1;
                    },

                    async delete() {
                        deleted.push(true);
                        currentComment = null;
                        return 1;
                    },
                },
            },
        },
    });

    // Public GET now uses a single PostgreSQL JOIN.

    pgPool.query = async (sql, params) => {
        queries.push({ sql, params });

        assert.match(
            sql,
            /FROM public\.comment AS c/i
        );

        assert.match(
            sql,
            /INNER JOIN public\.post AS p/i
        );

        assert.match(
            sql,
            /ON p\.id\s*=\s*c\."postId"/i
        );

        assert.match(
            sql,
            /WHERE c\.id\s*=\s*\$1/i
        );

        assert.match(
            sql,
            /p\.status\s*=\s*'published'/i
        );

        assert.match(
            sql,
            /p\.visibility\s*=\s*'public'/i
        );

        assert.match(
            sql,
            /p\."isAnonymous"\s*=\s*false/i
        );

        assert.equal(params.length, 1);
        assert.ok(Number.isSafeInteger(params[0]));

        const eligible =
            currentComment &&
            post &&
            currentComment.id === params[0] &&
            currentComment.postId === post.id &&
            post.status === "published" &&
            post.visibility === "public" &&
            post.isAnonymous === false;

        const rows = eligible
            ? [{
                id: currentComment.id,
                content: currentComment.content,
                userId: currentComment.userId,
                postId: currentComment.postId,
            }]
            : [];

        return {
            rows,
            rowCount: rows.length,
        };
    };

    return { updated, deleted, queries };
}

function makeComment(overrides = {}) {
    return {
        id: 1,
        content: "Good post!",
        userId: 7,
        postId: 5,
        ...overrides,
    };
}

function makePost(overrides = {}) {
    return {
        id: 5,
        status: "published",
        visibility: "public",
        isAnonymous: false,
        ...overrides,
    };
}

// --------------------------------------------------
// Authentication and comment creation
// --------------------------------------------------

test("comment creation requires authentication", async (t) => {
    const app = await createApp(t);

    const response = await app.inject({
        method: "POST",
        url: "/comments",
        payload: {
            content: "Test comment",
            postId: 1,
        },
    });

    assert.equal(response.statusCode, 401);
});

test("allows comments on ordinary public posts", async (t) => {
    const created = stubCommentCreation(
        makePost({ id: 1 })
    );

    const { app, token } = await createAuthenticatedApp(t);

    const response = await app.inject({
        method: "POST",
        url: "/comments",
        headers: authHeaders(token),
        payload: {
            content: "Good post!",
            postId: 1,
        },
    });

    assert.equal(response.statusCode, 201, response.body);
    assert.equal(created.length, 1);
    assert.equal(created[0].content, "Good post!");
    assert.equal(created[0].userId, 7);
    assert.equal(created[0].postId, 1);
});

test("rejects comments on anonymous posts", async (t) => {
    const created = stubCommentCreation(
        makePost({
            id: 1,
            isAnonymous: true,
        })
    );

    const { app, token } = await createAuthenticatedApp(t);

    const response = await app.inject({
        method: "POST",
        url: "/comments",
        headers: authHeaders(token),
        payload: {
            content: "Test comment",
            postId: 1,
        },
    });

    assert.equal(response.statusCode, 403);

    assert.equal(
        response.json().error,
        "Comments are disabled for anonymous posts"
    );

    assert.equal(created.length, 0);
});

test("rejects comments on private or unpublished posts", async (t) => {
    const { app, token } = await createAuthenticatedApp(t);

    const unavailablePosts = [
        makePost({
            id: 1,
            visibility: "private",
        }),
        makePost({
            id: 2,
            status: "unpublished",
        }),
    ];

    for (const post of unavailablePosts) {
        const created = stubCommentCreation(post);

        const response = await app.inject({
            method: "POST",
            url: "/comments",
            headers: authHeaders(token),
            payload: {
                content: "Test comment",
                postId: post.id,
            },
        });

        assert.equal(response.statusCode, 404);
        assert.equal(created.length, 0);
    }
});

test("rejects comments on nonexistent posts", async (t) => {
    const created = stubCommentCreation(null);

    const { app, token } = await createAuthenticatedApp(t);

    const response = await app.inject({
        method: "POST",
        url: "/comments",
        headers: authHeaders(token),
        payload: {
            content: "Test comment",
            postId: 999,
        },
    });

    assert.equal(response.statusCode, 404);
    assert.equal(response.json().error, "Post Not Found");
    assert.equal(created.length, 0);
});

// --------------------------------------------------
// Public comment retrieval
// --------------------------------------------------

test("users can fetch an existing comment without authentication", async (t) => {
    const comment = makeComment();

    const { queries } = stubCommentRecords(comment);

    const app = await createApp(t);

    const response = await app.inject({
        method: "GET",
        url: "/comments/1",
    });

    assert.equal(response.statusCode, 200, response.body);

    assert.deepEqual(response.json(), comment);

    assert.equal(queries.length, 1);
    assert.deepEqual(queries[0].params, [1]);
});

test("rejects invalid comment IDs when fetching comments", async (t) => {
    const { queries } = stubCommentRecords(makeComment());

    const app = await createApp(t);

    for (const id of ["abc", "0", "-1", "1.5"]) {
        const response = await app.inject({
            method: "GET",
            url: `/comments/${id}`,
        });

        assert.equal(
            response.statusCode,
            400,
            `GET /comments/${id} should return 400`
        );
    }

    assert.equal(queries.length, 0);
});

// --------------------------------------------------
// Comment updates
// --------------------------------------------------

test("comment updates require authentication", async (t) => {
    const app = await createApp(t);

    const response = await app.inject({
        method: "PATCH",
        url: "/comments/1",
        payload: {
            content: "Updated comment",
        },
    });

    assert.equal(response.statusCode, 401);
});

test("users can update their own comments", async (t) => {
    const { updated, queries } = stubCommentRecords(
        makeComment({
            content: "Original comment",
        })
    );

    const { app, token } = await createAuthenticatedApp(t, 7);

    const response = await app.inject({
        method: "PATCH",
        url: "/comments/1",
        headers: authHeaders(token),
        payload: {
            content: "Updated comment",
        },
    });

    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().content, "Updated comment");

    assert.equal(updated.length, 1);
    assert.equal(updated[0].content, "Updated comment");
    assert.equal(queries.length, 0);
});

test("users cannot update another user's comments", async (t) => {
    const { updated } = stubCommentRecords(
        makeComment({
            userId: 8,
            content: "Original comment",
        })
    );

    const { app, token } = await createAuthenticatedApp(t, 7);

    const response = await app.inject({
        method: "PATCH",
        url: "/comments/1",
        headers: authHeaders(token),
        payload: {
            content: "Unauthorized update",
        },
    });

    assert.equal(response.statusCode, 403);
    assert.equal(updated.length, 0);
});

// --------------------------------------------------
// Comment deletion
// --------------------------------------------------

test("comment deletion requires authentication", async (t) => {
    const app = await createApp(t);

    const response = await app.inject({
        method: "DELETE",
        url: "/comments/1",
    });

    assert.equal(response.statusCode, 401);
});

test("users can delete their own comments", async (t) => {
    const { deleted, queries } = stubCommentRecords(
        makeComment()
    );

    const { app, token } = await createAuthenticatedApp(t, 7);

    const response = await app.inject({
        method: "DELETE",
        url: "/comments/1",
        headers: authHeaders(token),
    });

    assert.equal(response.statusCode, 204);
    assert.equal(deleted.length, 1);
    assert.equal(queries.length, 0);
});

test("users cannot delete another user's comments", async (t) => {
    const { deleted } = stubCommentRecords(
        makeComment({ userId: 8 })
    );

    const { app, token } = await createAuthenticatedApp(t, 7);

    const response = await app.inject({
        method: "DELETE",
        url: "/comments/1",
        headers: authHeaders(token),
    });

    assert.equal(response.statusCode, 403);
    assert.equal(deleted.length, 0);
});

// --------------------------------------------------
// Validation and missing records
// --------------------------------------------------

test("rejects invalid comment IDs for PATCH and DELETE", async (t) => {
    const { app, token } = await createAuthenticatedApp(t);

    for (const id of ["abc", "0", "-1", "1.5"]) {
        for (const method of ["PATCH", "DELETE"]) {
            const response = await app.inject({
                method,
                url: `/comments/${id}`,
                headers: authHeaders(token),
                payload: method === "PATCH"
                    ? { content: "Updated comment" }
                    : undefined,
            });

            assert.equal(
                response.statusCode,
                400,
                `${method} /comments/${id} should return 400`
            );
        }
    }
});

test("returns 404 for nonexistent comments across GET, PATCH, and DELETE", async (t) => {
    const { queries } = stubCommentRecords(null);

    const { app, token } = await createAuthenticatedApp(t);

    const requests = [
        {
            method: "GET",
            url: "/comments/999",
        },
        {
            method: "PATCH",
            url: "/comments/999",
            payload: { content: "Updated" },
        },
        {
            method: "DELETE",
            url: "/comments/999",
        },
    ];

    for (const request of requests) {
        const response = await app.inject({
            ...request,
            headers: request.method === "GET"
                ? undefined
                : authHeaders(token),
        });

        assert.equal(
            response.statusCode,
            404,
            `${request.method} ${request.url} should return 404`
        );
    }

    assert.equal(queries.length, 1);
    assert.deepEqual(queries[0].params, [999]);
});

test("rejects invalid content when creating comments", async (t) => {
    const created = stubCommentCreation(
        makePost({ id: 1 })
    );

    const { app, token } = await createAuthenticatedApp(t);

    for (const content of ["", "   ", 123, null]) {
        const response = await app.inject({
            method: "POST",
            url: "/comments",
            headers: authHeaders(token),
            payload: {
                content,
                postId: 1,
            },
        });

        assert.equal(response.statusCode, 400);
    }

    assert.equal(created.length, 0);
});

test("rejects invalid content when updating comments", async (t) => {
    const { updated } = stubCommentRecords(
        makeComment({
            content: "Original comment",
        })
    );

    const { app, token } = await createAuthenticatedApp(t, 7);

    for (const content of ["", "   ", 123, null]) {
        const response = await app.inject({
            method: "PATCH",
            url: "/comments/1",
            headers: authHeaders(token),
            payload: { content },
        });

        assert.equal(response.statusCode, 400);
    }

    assert.equal(updated.length, 0);
});

// --------------------------------------------------
// Parent post visibility restrictions
// --------------------------------------------------

const unavailableParentPosts = [
    {
        name: "private",
        post: makePost({
            visibility: "private",
        }),
    },
    {
        name: "unpublished",
        post: makePost({
            status: "unpublished",
        }),
    },
    {
        name: "anonymous",
        post: makePost({
            isAnonymous: true,
        }),
    },
    {
        name: "missing",
        post: null,
    },
];

for (const { name, post } of unavailableParentPosts) {
    test(`hides comments belonging to ${name} posts`, async (t) => {
        const { queries } = stubCommentRecords(
            makeComment({
                content: "Existing comment",
            }),
            post
        );

        const app = await createApp(t);

        const response = await app.inject({
            method: "GET",
            url: "/comments/1",
        });

        assert.equal(response.statusCode, 404);

        assert.equal(
            response.json().error,
            "Comment Not Found"
        );

        assert.equal(queries.length, 1);
        assert.deepEqual(queries[0].params, [1]);
    });
}

test("authors can delete comments on private posts", async (t) => {
    const { deleted, queries } = stubCommentRecords(
        makeComment(),
        makePost({
            visibility: "private",
        })
    );

    const { app, token } = await createAuthenticatedApp(t, 7);

    const response = await app.inject({
        method: "DELETE",
        url: "/comments/1",
        headers: authHeaders(token),
    });

    assert.equal(response.statusCode, 204);
    assert.equal(deleted.length, 1);
    assert.equal(queries.length, 0);
});

test("rejects missing and malformed comment bodies", async (t) => {
    const { app, token } = await createAuthenticatedApp(t);

    for (const [method, url] of [
        ["POST", "/comments"],
        ["PATCH", "/comments/1"],
    ]) {
        for (const payload of [undefined, [], "null"]) {
            const response = await app.inject({
                method,
                url,
                headers: {
                    ...authHeaders(token),
                    ...(payload === "null"
                        ? { "content-type": "application/json" }
                        : {}),
                },
                payload,
            });

            assert.equal(
                response.statusCode,
                400,
                response.body
            );
        }
    }
});

test("rejects comment content exceeding 2000 characters", async (t) => {
    const { app, token } = await createAuthenticatedApp(t);

    for (const [method, url] of [
        ["POST", "/comments"],
        ["PATCH", "/comments/1"],
    ]) {
        const response = await app.inject({
            method,
            url,
            headers: authHeaders(token),
            payload: {
                postId: 1,
                content: "a".repeat(2001),
            },
        });

        assert.equal(response.statusCode, 400, response.body);

        assert.equal(
            response.json().error,
            "Invalid comment content"
        );
    }
});

// --------------------------------------------------
// Additional query optimization tests
// --------------------------------------------------

test("public comment retrieval returns only selected fields", async (t) => {
    const { queries } = stubCommentRecords(
        makeComment({
            internalField: "private-value",
        })
    );

    const app = await createApp(t);

    const response = await app.inject({
        method: "GET",
        url: "/comments/1",
    });

    assert.equal(response.statusCode, 200, response.body);

    assert.deepEqual(
        Object.keys(response.json()).sort(),
        ["content", "id", "postId", "userId"]
    );

    assert.equal(queries.length, 1);
});

test("public comment retrieval uses the requested ID as a query parameter", async (t) => {
    const { queries } = stubCommentRecords(
        makeComment({ id: 123 })
    );

    const app = await createApp(t);

    const response = await app.inject({
        method: "GET",
        url: "/comments/123",
    });

    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().id, 123);

    assert.equal(queries.length, 1);
    assert.deepEqual(queries[0].params, [123]);
});

test("public comment retrieval rejects a mismatched parent post", async (t) => {
    const { queries } = stubCommentRecords(
        makeComment(),
        makePost({ id: 999 })
    );

    const app = await createApp(t);

    const response = await app.inject({
        method: "GET",
        url: "/comments/1",
    });

    assert.equal(response.statusCode, 404);
    assert.equal(queries.length, 1);
});
