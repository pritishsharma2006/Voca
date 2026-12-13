import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";

import { pgPool } from "../src/config/postgres.ts";
import { db } from "../src/prisma/db.ts";

import { getPublicAudioById } from "../src/data/audio.ts";
import { getPublicCommentById } from "../src/data/comment.ts";

import authPlugin from "../src/plugins/auth.ts";
import { audioRoutes } from "../src/routes/audio.ts";
import { commentRoutes } from "../src/routes/comment.ts";

import "./helpers/jwt-secret.mjs";

// Prevent execution against development or production databases.

const databaseUrl = new URL(process.env.DATABASE_URL);

if (
    !["localhost", "127.0.0.1"].includes(databaseUrl.hostname) ||
    databaseUrl.pathname !== "/voca_outbox_test"
) {
    throw new Error(
        "Integration tests require the local test database"
    );
}

const suffix = randomUUID()
    .replaceAll("-", "")
    .slice(0, 12);

const createdUserIds = [];
const createdAudioIds = [];
const createdPostIds = [];
const createdCommentIds = [];

let app;
let owner;
let commenter;

let publicFixture;
let privateFixture;
let unpublishedFixture;
let anonymousFixture;
let unpublishedPrivateFixture;
let draftAudio;

// --------------------------------------------------
// Fixture creation
// --------------------------------------------------

async function createUser(name) {
    const username = `${name}_${suffix}`;

    const result = await pgPool.query(
        `INSERT INTO public."user"
            (username, email, password, "updatedAt")
         VALUES ($1, $2, $3, NOW())
         RETURNING id, username`,
        [
            username,
            `${username}@example.test`,
            "integration-test-placeholder",
        ]
    );

    const user = result.rows[0];

    createdUserIds.push(user.id);

    return user;
}

async function createAudio(userId) {
    const result = await pgPool.query(
        `INSERT INTO public.audio
            ("audioRef", "cloudinaryPublicId",
             "storageProvider", "storageKey",
             length, "userId")
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING
            id,
            "audioRef",
            "storageProvider",
            "storageKey",
            length`,
        [
            `https://example.test/${randomUUID()}.mp3`,
            `integration/${randomUUID()}`,
            "cloudinary",
            null,
            42,
            userId,
        ]
    );

    const audio = result.rows[0];

    createdAudioIds.push(audio.id);

    return audio;
}

async function createPost(
    userId,
    audioId,
    {
        status = "published",
        visibility = "public",
        isAnonymous = false,
    } = {}
) {
    const result = await pgPool.query(
        `INSERT INTO public.post
            ("userId", "audioId", status, visibility,
             "isAnonymous", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, NOW())
         RETURNING id`,
        [
            userId,
            audioId,
            status,
            visibility,
            isAnonymous,
        ]
    );

    const postId = result.rows[0].id;

    createdPostIds.push(postId);

    return postId;
}

async function createComment(userId, postId) {
    const result = await pgPool.query(
        `INSERT INTO public.comment
            (content, "userId", "postId", "updatedAt")
         VALUES ($1, $2, $3, NOW())
         RETURNING id, content, "userId", "postId"`,
        [
            `Integration comment ${randomUUID()}`,
            userId,
            postId,
        ]
    );

    const comment = result.rows[0];

    createdCommentIds.push(comment.id);

    return comment;
}

async function createFixture(options = {}) {
    const audio = await createAudio(owner.id);

    const postId = await createPost(
        owner.id,
        audio.id,
        options
    );

    const comment = await createComment(
        commenter.id,
        postId
    );

    return {
        audio,
        postId,
        comment,
    };
}

// --------------------------------------------------
// Setup
// --------------------------------------------------

before(async () => {
    owner = await createUser("resourceowner");
    commenter = await createUser("resourcecommenter");

    publicFixture = await createFixture();

    privateFixture = await createFixture({
        visibility: "private",
    });

    unpublishedFixture = await createFixture({
        status: "unpublished",
    });

    anonymousFixture = await createFixture({
        isAnonymous: true,
    });

    unpublishedPrivateFixture = await createFixture({
        status: "unpublished",
        visibility: "private",
    });

    draftAudio = await createAudio(owner.id);

    app = Fastify({ logger: false });

    app.register(authPlugin);
    app.register(audioRoutes);
    app.register(commentRoutes);

    await app.ready();
});

// --------------------------------------------------
// Cleanup
// --------------------------------------------------

after(async () => {
    try {
        if (app) {
            await app.close();
        }

        if (createdCommentIds.length > 0) {
            await pgPool.query(
                `DELETE FROM public.comment
                 WHERE id = ANY($1::int[])`,
                [createdCommentIds]
            );
        }

        if (createdPostIds.length > 0) {
            await pgPool.query(
                `DELETE FROM public.post
                 WHERE id = ANY($1::int[])`,
                [createdPostIds]
            );
        }

        if (createdAudioIds.length > 0) {
            await pgPool.query(
                `DELETE FROM public.audio
                 WHERE id = ANY($1::int[])`,
                [createdAudioIds]
            );
        }

        if (createdUserIds.length > 0) {
            await pgPool.query(
                `DELETE FROM public."user"
                 WHERE id = ANY($1::int[])`,
                [createdUserIds]
            );
        }
    } finally {
        await Promise.allSettled([
            db.close(),
            pgPool.end(),
        ]);
    }
});

// --------------------------------------------------
// Public audio database tests
// --------------------------------------------------

test("retrieves audio belonging to a public published post", async () => {
    const audio = await getPublicAudioById(
        publicFixture.audio.id
    );

    assert.deepEqual(audio, publicFixture.audio);
});

test("public audio retrieval exposes only selected fields", async () => {
    const audio = await getPublicAudioById(
        publicFixture.audio.id
    );

    assert.deepEqual(
        Object.keys(audio).sort(),
        [
            "id",
            "audioRef",
            "storageProvider",
            "storageKey",
            "length",
        ].sort()
    );

    assert.equal("userId" in audio, false);
    assert.equal("cloudinaryPublicId" in audio, false);
});

test("retrieves audio belonging to anonymous public posts", async () => {
    const audio = await getPublicAudioById(
        anonymousFixture.audio.id
    );

    assert.deepEqual(audio, anonymousFixture.audio);
});

test("rejects audio belonging to private posts", async () => {
    const audio = await getPublicAudioById(
        privateFixture.audio.id
    );

    assert.equal(audio, null);
});

test("rejects audio belonging to unpublished posts", async () => {
    const audio = await getPublicAudioById(
        unpublishedFixture.audio.id
    );

    assert.equal(audio, null);
});

test("rejects audio belonging to unpublished private posts", async () => {
    const audio = await getPublicAudioById(
        unpublishedPrivateFixture.audio.id
    );

    assert.equal(audio, null);
});

test("rejects draft audio without an associated post", async () => {
    const audio = await getPublicAudioById(
        draftAudio.id
    );

    assert.equal(audio, null);
});

test("nonexistent audio returns null", async () => {
    const audio = await getPublicAudioById(-1);

    assert.equal(audio, null);
});

// --------------------------------------------------
// Public comment database tests
// --------------------------------------------------

test("retrieves comments belonging to public published posts", async () => {
    const comment = await getPublicCommentById(
        publicFixture.comment.id
    );

    assert.deepEqual(
        comment,
        publicFixture.comment
    );
});

test("public comment retrieval exposes only selected fields", async () => {
    const comment = await getPublicCommentById(
        publicFixture.comment.id
    );

    assert.deepEqual(
        Object.keys(comment).sort(),
        ["id", "content", "userId", "postId"].sort()
    );

    assert.equal("createdAt" in comment, false);
    assert.equal("updatedAt" in comment, false);
});

test("rejects comments belonging to private posts", async () => {
    const comment = await getPublicCommentById(
        privateFixture.comment.id
    );

    assert.equal(comment, null);
});

test("rejects comments belonging to unpublished posts", async () => {
    const comment = await getPublicCommentById(
        unpublishedFixture.comment.id
    );

    assert.equal(comment, null);
});

test("rejects comments belonging to anonymous posts", async () => {
    const comment = await getPublicCommentById(
        anonymousFixture.comment.id
    );

    assert.equal(comment, null);
});

test("rejects comments belonging to unpublished private posts", async () => {
    const comment = await getPublicCommentById(
        unpublishedPrivateFixture.comment.id
    );

    assert.equal(comment, null);
});

test("nonexistent comment returns null", async () => {
    const comment = await getPublicCommentById(-1);

    assert.equal(comment, null);
});

// --------------------------------------------------
// HTTP endpoint tests
// --------------------------------------------------

test("public audio endpoint returns eligible audio metadata", async () => {
    const response = await app.inject({
        method: "GET",
        url: `/audio/${publicFixture.audio.id}`,
    });

    assert.equal(response.statusCode, 200, response.body);

    const body = response.json();

    assert.equal(body.id, publicFixture.audio.id);
    assert.equal(body.audioRef, publicFixture.audio.audioRef);
    assert.equal(body.length, publicFixture.audio.length);

    assert.equal("userId" in body, false);
    assert.equal("cloudinaryPublicId" in body, false);
});

test("anonymous audio is accessible through the public endpoint", async () => {
    const response = await app.inject({
        method: "GET",
        url: `/audio/${anonymousFixture.audio.id}`,
    });

    assert.equal(response.statusCode, 200, response.body);

    assert.equal(
        response.json().id,
        anonymousFixture.audio.id
    );
});

test("public audio endpoint rejects unavailable audio", async () => {
    const unavailableIds = [
        privateFixture.audio.id,
        unpublishedFixture.audio.id,
        unpublishedPrivateFixture.audio.id,
        draftAudio.id,
    ];

    for (const id of unavailableIds) {
        const response = await app.inject({
            method: "GET",
            url: `/audio/${id}`,
        });

        assert.equal(
            response.statusCode,
            404,
            `Audio ${id} should not be publicly accessible`
        );

        assert.equal(
            response.json().error,
            "Audio Not Found"
        );
    }
});

test("public comment endpoint returns eligible comments", async () => {
    const response = await app.inject({
        method: "GET",
        url: `/comments/${publicFixture.comment.id}`,
    });

    assert.equal(response.statusCode, 200, response.body);

    assert.deepEqual(
        response.json(),
        publicFixture.comment
    );
});

test("public comment endpoint rejects unavailable comments", async () => {
    const unavailableIds = [
        privateFixture.comment.id,
        unpublishedFixture.comment.id,
        anonymousFixture.comment.id,
        unpublishedPrivateFixture.comment.id,
    ];

    for (const id of unavailableIds) {
        const response = await app.inject({
            method: "GET",
            url: `/comments/${id}`,
        });

        assert.equal(
            response.statusCode,
            404,
            `Comment ${id} should not be publicly accessible`
        );

        assert.equal(
            response.json().error,
            "Comment Not Found"
        );
    }
});

// --------------------------------------------------
// Dynamic visibility and publication tests
// --------------------------------------------------

test("changing post visibility immediately affects public retrieval", async () => {
    const { postId, audio, comment } = publicFixture;

    try {
        assert.ok(await getPublicAudioById(audio.id));
        assert.ok(await getPublicCommentById(comment.id));

        await pgPool.query(
            `UPDATE public.post
             SET visibility = 'private',
                 "updatedAt" = NOW()
             WHERE id = $1`,
            [postId]
        );

        assert.equal(
            await getPublicAudioById(audio.id),
            null
        );

        assert.equal(
            await getPublicCommentById(comment.id),
            null
        );
    } finally {
        await pgPool.query(
            `UPDATE public.post
             SET visibility = 'public',
                 "updatedAt" = NOW()
             WHERE id = $1`,
            [postId]
        );
    }

    assert.ok(await getPublicAudioById(audio.id));
    assert.ok(await getPublicCommentById(comment.id));
});

test("unpublishing a post hides both audio and comments", async () => {
    const { postId, audio, comment } = publicFixture;

    try {
        await pgPool.query(
            `UPDATE public.post
             SET status = 'unpublished',
                 "updatedAt" = NOW()
             WHERE id = $1`,
            [postId]
        );

        assert.equal(
            await getPublicAudioById(audio.id),
            null
        );

        assert.equal(
            await getPublicCommentById(comment.id),
            null
        );
    } finally {
        await pgPool.query(
            `UPDATE public.post
             SET status = 'published',
                 "updatedAt" = NOW()
             WHERE id = $1`,
            [postId]
        );
    }

    assert.ok(await getPublicAudioById(audio.id));
    assert.ok(await getPublicCommentById(comment.id));
});

test("making a post anonymous hides comments but preserves audio access", async () => {
    const { postId, audio, comment } = publicFixture;

    try {
        await pgPool.query(
            `UPDATE public.post
             SET "isAnonymous" = true,
                 "updatedAt" = NOW()
             WHERE id = $1`,
            [postId]
        );

        assert.deepEqual(
            await getPublicAudioById(audio.id),
            audio
        );

        assert.equal(
            await getPublicCommentById(comment.id),
            null
        );
    } finally {
        await pgPool.query(
            `UPDATE public.post
             SET "isAnonymous" = false,
                 "updatedAt" = NOW()
             WHERE id = $1`,
            [postId]
        );
    }

    assert.deepEqual(
        await getPublicCommentById(comment.id),
        comment
    );
});
