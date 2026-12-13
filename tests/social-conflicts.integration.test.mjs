
import "dotenv/config";
import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";

// Protect the main database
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

const { default: authPlugin } =
    await import("../src/plugins/auth.ts");

const { postRoutes } =
    await import("../src/routes/post.ts");

const { bookmarkRoutes } =
    await import("../src/routes/bookmark.ts");

const { reshareRoutes } =
    await import("../src/routes/reshare.ts");

const { followRoutes } =
    await import("../src/routes/follow.ts");

const suffix = randomUUID().replaceAll("-", "").slice(0, 12);

const app = Fastify({ logger: false });

const users = [];
const audios = [];

let owner;
let actor;
let publicPost;

let ownerHeaders;
let actorHeaders;

async function createUser(label) {
    const user = await db.orm.public.User.create({
        username: `${label}_${suffix}`,
        email: `${label}_${suffix}@voca.test`,
        password: "integration-test-only",
        updatedAt: new Date().toISOString(),
    });

    users.push(user.id);

    return user;
}

async function createAudio(userId) {
    const audio = await db.orm.public.Audio.create({
        audioRef: "https://example.com/social-test.mp3",
        cloudinaryPublicId: `social_${randomUUID()}`,
        length: 30,
        userId,
    });

    audios.push(audio.id);

    return audio;
}

function authenticatedHeaders(user) {
    return {
        authorization: `Bearer ${app.jwt.sign({
            userId: user.id,
            username: user.username,
        })}`,
    };
}

async function concurrentCreate(url, headers, payload) {
    const responses = await Promise.all([
        app.inject({
            method: "POST",
            url,
            headers,
            payload,
        }),

        app.inject({
            method: "POST",
            url,
            headers,
            payload,
        }),
    ]);

    const codes = responses
        .map((response) => response.statusCode)
        .sort((a, b) => a - b);

    assert.deepEqual(
        codes,
        [201, 409],
        responses.map((r) => r.body).join("\n")
    );

    return responses.find(
        (response) => response.statusCode === 409
    );
}

before(async () => {
    owner = await createUser("social_owner");
    actor = await createUser("social_actor");

    const audio = await createAudio(owner.id);

    publicPost = await db.orm.public.Post.create({
        userId: owner.id,
        audioId: audio.id,
        status: "published",
        visibility: "public",
        updatedAt: new Date().toISOString(),
    });

    app.register(authPlugin);
    app.register(postRoutes);
    app.register(bookmarkRoutes);
    app.register(reshareRoutes);
    app.register(followRoutes);

    await app.ready();

    ownerHeaders = authenticatedHeaders(owner);
    actorHeaders = authenticatedHeaders(actor);
});

after(async () => {
    try {
        await app.close();
    } finally {
        try {
            await pgPool.query(
                `DELETE FROM public.bookmark
                 WHERE "userId" = ANY($1::int[])`,
                [users]
            );

            await pgPool.query(
                `DELETE FROM public.reshare
                 WHERE "userId" = ANY($1::int[])`,
                [users]
            );

            await pgPool.query(
                `DELETE FROM public.follow
                 WHERE "followerId" = ANY($1::int[])
                    OR "followingId" = ANY($1::int[])`,
                [users]
            );

            await pgPool.query(
                `DELETE FROM public.post
                 WHERE "audioId" = ANY($1::int[])`,
                [audios]
            );

            await pgPool.query(
                `DELETE FROM public.audio
                 WHERE id = ANY($1::int[])`,
                [audios]
            );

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


// TEST 1 — Concurrent duplicate post creation

test("concurrent publishing of the same audio creates only one post", async () => {
    const audio = await createAudio(owner.id);

    const conflict = await concurrentCreate(
        "/posts",
        ownerHeaders,
        {
            audioId: audio.id,
            status: "published",
            visibility: "public",
        }
    );

    assert.equal(
        conflict.json().error,
        "Audio Already Used"
    );

    const result = await pgPool.query(
        `SELECT COUNT(*)::int AS count
         FROM public.post
         WHERE "audioId" = $1`,
        [audio.id]
    );

    assert.equal(result.rows[0].count, 1);
});


// TEST 2 — Concurrent duplicate bookmarks

test("concurrent duplicate bookmarks create only one bookmark", async () => {
    const conflict = await concurrentCreate(
        "/bookmarks",
        actorHeaders,
        {
            postId: publicPost.id,
        }
    );

    assert.equal(
        conflict.json().error,
        "Bookmark already exists"
    );

    const result = await pgPool.query(
        `SELECT COUNT(*)::int AS count
         FROM public.bookmark
         WHERE "userId" = $1 AND "postId" = $2`,
        [actor.id, publicPost.id]
    );

    assert.equal(result.rows[0].count, 1);
});


// TEST 3 — Concurrent duplicate reshares

test("concurrent duplicate reshares create only one reshare", async () => {
    const conflict = await concurrentCreate(
        "/reshares",
        actorHeaders,
        {
            postId: publicPost.id,
        }
    );

    assert.equal(
        conflict.json().error,
        "Reshare already exists"
    );

    const result = await pgPool.query(
        `SELECT COUNT(*)::int AS count
         FROM public.reshare
         WHERE "userId" = $1 AND "postId" = $2`,
        [actor.id, publicPost.id]
    );

    assert.equal(result.rows[0].count, 1);
});


// TEST 4 — Concurrent duplicate follows

test("concurrent duplicate follows create only one follow relationship", async () => {
    const conflict = await concurrentCreate(
        "/follows",
        actorHeaders,
        {
            followingId: owner.id,
        }
    );

    assert.equal(
        conflict.json().error,
        "Already following this user"
    );

    const result = await pgPool.query(
        `SELECT COUNT(*)::int AS count
         FROM public.follow
         WHERE "followerId" = $1
           AND "followingId" = $2`,
        [actor.id, owner.id]
    );

    assert.equal(result.rows[0].count, 1);
});
