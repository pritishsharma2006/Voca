import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";
import authPlugin from "../src/plugins/auth.ts";
import { commentRoutes } from "../src/routes/comment.ts";
import { db } from "../src/prisma/db.ts";

import "./helpers/jwt-secret.mjs";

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
    app.register(commentRoutes);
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
    let currentComment = comment ? { ...comment } : null;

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
                        return 1;
                    },
                },
            },
        },
    });

    return { updated, deleted };
}

// Authentication tests

test("comment creation requires authentication", async () => {
    const app = await createApp();

    try {
        const response = await app.inject({
            method: "POST",
            url: "/comments",
            payload: {
                content: "Test comment",
                postId: 1,
            },
        });

        assert.equal(response.statusCode, 401);
    } finally {
        await app.close();
    }
});

// Comment creation tests

test("allows comments on ordinary public posts", async () => {
    const created = stubCommentCreation({
        id: 1,
        status: "published",
        visibility: "public",
        isAnonymous: false,
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "POST",
            url: "/comments",
            headers: {
                authorization: `Bearer ${token}`,
            },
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
    } finally {
        await app.close();
    }
});

test("rejects comments on anonymous posts", async () => {
    const created = stubCommentCreation({
        id: 1,
        status: "published",
        visibility: "public",
        isAnonymous: true,
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "POST",
            url: "/comments",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
                content: "Test comment",
                postId: 1,
            },
        });

        assert.equal(response.statusCode, 403);
        assert.equal(response.json().error,
            "Comments are disabled for anonymous posts");
        assert.equal(created.length, 0);
    } finally {
        await app.close();
    }
});

test("rejects comments on private or unpublished posts", async () => {
    const unavailablePosts = [
        {
            id: 1,
            status: "published",
            visibility: "private",
            isAnonymous: false,
        },
        {
            id: 2,
            status: "unpublished",
            visibility: "public",
            isAnonymous: false,
        },
    ];

    for (const post of unavailablePosts) {
        const created = stubCommentCreation(post);
        const { app, token } = await createAuthenticatedApp();

        try {
            const response = await app.inject({
                method: "POST",
                url: "/comments",
                headers: {
                    authorization: `Bearer ${token}`,
                },
                payload: {
                    content: "Test comment",
                    postId: post.id,
                },
            });

            assert.equal(response.statusCode, 404);
            assert.equal(created.length, 0);
        } finally {
            await app.close();
        }
    }
});

test("rejects comments on nonexistent posts", async () => {
    const created = stubCommentCreation(null);
    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "POST",
            url: "/comments",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
                content: "Test comment",
                postId: 999,
            },
        });

        assert.equal(response.statusCode, 404);
        assert.equal(response.json().error, "Post Not Found");
        assert.equal(created.length, 0);
    } finally {
        await app.close();
    }
});

test("users can fetch an existing comment without authentication", async () => {
    stubCommentRecords({
        id: 1,
        content: "Good post!",
        userId: 7,
        postId: 5,
    });

    const app = await createApp();

    try {
        const response = await app.inject({
            method: "GET",
            url: "/comments/1",
        });

        assert.equal(response.statusCode, 200);
        assert.equal(response.json().id, 1);
        assert.equal(response.json().content, "Good post!");
        assert.equal(response.json().userId, 7);
    } finally {
        await app.close();
    }
});

test("rejects invalid comment IDs when fetching comments", async () => {
    const app = await createApp();

    try {
        const invalidIds = ["abc", "0", "-1", "1.5"];

        for (const id of invalidIds) {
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
    } finally {
        await app.close();
    }
});

test("comment updates require authentication", async () => {
    const app = await createApp();

    try {
        const response = await app.inject({
            method: "PATCH",
            url: "/comments/1",
            payload: {
                content: "Updated comment",
            },
        });

        assert.equal(response.statusCode, 401);
    } finally {
        await app.close();
    }
});

test("users can update their own comments", async () => {
    const { updated } = stubCommentRecords({
        id: 1,
        content: "Original comment",
        userId: 7,
        postId: 5,
    });

    const { app, token } = await createAuthenticatedApp(7);

    try {
        const response = await app.inject({
            method: "PATCH",
            url: "/comments/1",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
                content: "Updated comment",
            },
        });

        assert.equal(response.statusCode, 200, response.body);
        assert.equal(response.json().content, "Updated comment");
        assert.equal(updated.length, 1);
        assert.equal(updated[0].content, "Updated comment");
    } finally {
        await app.close();
    }
});

test("users cannot update another user's comments", async () => {
    const { updated } = stubCommentRecords({
        id: 1,
        content: "Original comment",
        userId: 8,
        postId: 5,
    });

    const { app, token } = await createAuthenticatedApp(7);

    try {
        const response = await app.inject({
            method: "PATCH",
            url: "/comments/1",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
                content: "Unauthorized update",
            },
        });

        assert.equal(response.statusCode, 403);
        assert.equal(updated.length, 0);
    } finally {
        await app.close();
    }
});

test("comment deletion requires authentication", async () => {
    const app = await createApp();

    try {
        const response = await app.inject({
            method: "DELETE",
            url: "/comments/1",
        });

        assert.equal(response.statusCode, 401);
    } finally {
        await app.close();
    }
});

test("users can delete their own comments", async () => {
    const { deleted } = stubCommentRecords({
        id: 1,
        content: "Test comment",
        userId: 7,
        postId: 5,
    });

    const { app, token } = await createAuthenticatedApp(7);

    try {
        const response = await app.inject({
            method: "DELETE",
            url: "/comments/1",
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

test("users cannot delete another user's comments", async () => {
    const { deleted } = stubCommentRecords({
        id: 1,
        content: "Test comment",
        userId: 8,
        postId: 5,
    });

    const { app, token } = await createAuthenticatedApp(7);

    try {
        const response = await app.inject({
            method: "DELETE",
            url: "/comments/1",
            headers: {
                authorization: `Bearer ${token}`,
            },
        });

        assert.equal(response.statusCode, 403);
        assert.equal(deleted.length, 0);
    } finally {
        await app.close();
    }
});

test("rejects invalid comment IDs for PATCH and DELETE", async () => {
    const { app, token } = await createAuthenticatedApp();

    try {
        const invalidIds = ["abc", "0", "-1", "1.5"];

        for (const id of invalidIds) {
            for (const method of ["PATCH", "DELETE"]) {
                const response = await app.inject({
                    method,
                    url: `/comments/${id}`,
                    headers: {
                        authorization: `Bearer ${token}`,
                    },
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
    } finally {
        await app.close();
    }
});

test("returns 404 for nonexistent comments across GET, PATCH, and DELETE", async () => {
    stubCommentRecords(null);

    const app = await createApp();
    const token = app.jwt.sign({
        userId: 7,
        username: "test-user",
    });

    try {
        const requests = [
            { method: "GET", url: "/comments/999" },
            { method: "PATCH", url: "/comments/999", payload: { content: "Updated" } },
            { method: "DELETE", url: "/comments/999" },
        ];

        for (const request of requests) {
            const response = await app.inject({
                ...request,
                headers: request.method === "GET"
                    ? undefined
                    : { authorization: `Bearer ${token}` },
            });

            assert.equal(
                response.statusCode,
                404,
                `${request.method} ${request.url} should return 404`
            );
        }
    } finally {
        await app.close();
    }
});

test("rejects invalid content when creating comments", async () => {
    const created = stubCommentCreation({
        id: 1,
        status: "published",
        visibility: "public",
        isAnonymous: false,
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const invalidContents = ["", "   ", 123, null];

        for (const content of invalidContents) {
            const response = await app.inject({
                method: "POST",
                url: "/comments",
                headers: {
                    authorization: `Bearer ${token}`,
                },
                payload: {
                    content,
                    postId: 1,
                },
            });

            assert.equal(response.statusCode, 400);
        }

        assert.equal(created.length, 0);
    } finally {
        await app.close();
    }
});

test("rejects invalid content when updating comments", async () => {
    const { updated } = stubCommentRecords({
        id: 1,
        content: "Original comment",
        userId: 7,
        postId: 5,
    });

    const { app, token } = await createAuthenticatedApp(7);

    try {
        const invalidContents = ["", "   ", 123, null];

        for (const content of invalidContents) {
            const response = await app.inject({
                method: "PATCH",
                url: "/comments/1",
                headers: {
                    authorization: `Bearer ${token}`,
                },
                payload: { content },
            });

            assert.equal(response.statusCode, 400);
        }

        assert.equal(updated.length, 0);
    } finally {
        await app.close();
    }
});

const unavailableParentPosts = [
    {
        name: "private",
        post: {
            id: 5,
            status: "published",
            visibility: "private",
            isAnonymous: false,
        },
    },
    {
        name: "unpublished",
        post: {
            id: 5,
            status: "unpublished",
            visibility: "public",
            isAnonymous: false,
        },
    },
    {
        name: "anonymous",
        post: {
            id: 5,
            status: "published",
            visibility: "public",
            isAnonymous: true,
        },
    },
    {
        name: "missing",
        post: null,
    },
];

for (const { name, post } of unavailableParentPosts) {
    test(`hides comments belonging to ${name} posts`, async () => {
        stubCommentRecords({
            id: 1,
            content: "Existing comment",
            userId: 7,
            postId: 5,
        }, post);

        const app = await createApp();

        try {
            const response = await app.inject({
                method: "GET",
                url: "/comments/1",
            });

            assert.equal(response.statusCode, 404);
            assert.equal(
                response.json().error,
                "Comment Not Found"
            );
        } finally {
            await app.close();
        }
    });
}

test("authors can delete comments on private posts", async () => {
    const { deleted } = stubCommentRecords({
        id: 1,
        content: "Existing comment",
        userId: 7,
        postId: 5,
    }, {
        id: 5,
        status: "published",
        visibility: "private",
        isAnonymous: false,
    });

    const { app, token } = await createAuthenticatedApp(7);

    try {
        const response = await app.inject({
            method: "DELETE",
            url: "/comments/1",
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

test("rejects missing and malformed comment bodies", async () => {
    const { app, token } = await createAuthenticatedApp();

    try {
        for (const [method, url] of [
            ["POST", "/comments"],
            ["PATCH", "/comments/1"],
        ]) {
            for (const payload of [undefined, [], "null"]) {
                const response = await app.inject({
                    method,
                    url,
                    headers: {
                        authorization: `Bearer ${token}`,
                        ...(payload === "null"
                            ? { "content-type": "application/json" }
                            : {}),
                    },
                    payload,
                });

                assert.equal(response.statusCode, 400, response.body);
            }
        }
    } finally {
        await app.close();
    }
});

test("rejects comment content exceeding 2000 characters", async () => {
    const { app, token } = await createAuthenticatedApp();

    try {
        for (const [method, url] of [
            ["POST", "/comments"],
            ["PATCH", "/comments/1"],
        ]) {
            const response = await app.inject({
                method,
                url,
                headers: {
                    authorization: `Bearer ${token}`,
                },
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
    } finally {
        await app.close();
    }
});