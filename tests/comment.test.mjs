import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";
import authPlugin from "../src/plugins/auth.ts";
import { commentRoutes } from "../src/routes/comment.ts";
import { db } from "../src/prisma/db.ts";

process.env.JWT_SECRET ??= "comment-test-secret";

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