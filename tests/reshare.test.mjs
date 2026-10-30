
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";
import authPlugin from "../src/plugins/auth.ts";
import { reshareRoutes } from "../src/routes/reshare.ts";
import { db } from "../src/prisma/db.ts";

process.env.JWT_SECRET ??= "reshare-test-secret";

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
    app.register(reshareRoutes);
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

function stubReshareCreation(post) {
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
                Reshare: {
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

test("reshare creation requires authentication", async () => {
    const app = await createApp();

    try {
        const response = await app.inject({
            method: "POST",
            url: "/reshares",
            payload: {
                postId: 1,
            },
        });

        assert.equal(response.statusCode, 401);
    } finally {
        await app.close();
    }
});

// Reshare creation tests

test("allows resharing ordinary public posts", async () => {
    const created = stubReshareCreation({
        id: 1,
        status: "published",
        visibility: "public",
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "POST",
            url: "/reshares",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
                postId: 1,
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

test("allows resharing anonymous public posts", async () => {
    const created = stubReshareCreation({
        id: 1,
        status: "published",
        visibility: "public",
    });

    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "POST",
            url: "/reshares",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
                postId: 1,
            },
        });

        assert.equal(response.statusCode, 201, response.body);
        assert.equal(created.length, 1);
        assert.equal(created[0].postId, 1);
    } finally {
        await app.close();
    }
});

test("rejects reshares for private or unpublished posts", async () => {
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
        const created = stubReshareCreation(post);
        const { app, token } = await createAuthenticatedApp();

        try {
            const response = await app.inject({
                method: "POST",
                url: "/reshares",
                headers: {
                    authorization: `Bearer ${token}`,
                },
                payload: {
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

test("rejects reshares for nonexistent posts", async () => {
    const created = stubReshareCreation(null);
    const { app, token } = await createAuthenticatedApp();

    try {
        const response = await app.inject({
            method: "POST",
            url: "/reshares",
            headers: {
                authorization: `Bearer ${token}`,
            },
            payload: {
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

test("rejects invalid postId values", async () => {
    const invalidIds = [0, -1, 1.5, "abc", null];

    for (const postId of invalidIds) {
        const { app, token } = await createAuthenticatedApp();

        try {
            const response = await app.inject({
                method: "POST",
                url: "/reshares",
                headers: {
                    authorization: `Bearer ${token}`,
                },
                payload: {
                    postId,
                },
            });

            assert.equal(response.statusCode, 400);
        } finally {
            await app.close();
        }
    }
});
