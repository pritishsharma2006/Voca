import assert from "node:assert/strict";
import { beforeEach, afterEach, test } from "node:test";
import Fastify from "fastify";

import { pgPool } from "../src/config/postgres.ts";
import { audioRoutes } from "../src/routes/audio.ts";

const originalQuery = pgPool.query;

beforeEach(() => {
  pgPool.query = async () => {
    assert.fail("Unexpected PostgreSQL query");
  };
});

afterEach(() => {
  pgPool.query = originalQuery;
});

function stubPublicAudio(audio, post = {
  audioId: audio?.id,
  status: "published",
  visibility: "public",
  isAnonymous: false,
}) {
  const calls = [];

  pgPool.query = async (sql, params) => {
    calls.push({ sql, params });

    assert.match(sql, /FROM public\.audio AS a/i);
    assert.match(sql, /INNER JOIN public\.post AS p/i);
    assert.match(sql, /ON p\."audioId"\s*=\s*a\.id/i);
    assert.match(sql, /WHERE a\.id\s*=\s*\$1/i);
    assert.match(sql, /p\.status\s*=\s*'published'/i);
    assert.match(sql, /p\.visibility\s*=\s*'public'/i);

    assert.doesNotMatch(sql, /"isAnonymous"/i);
    assert.doesNotMatch(sql, /"userId"/i);
    assert.doesNotMatch(sql, /"cloudinaryPublicId"/i);

    assert.deepEqual(params, [5]);

    const eligible =
      audio &&
      post &&
      audio.id === params[0] &&
      post.audioId === audio.id &&
      post.status === "published" &&
      post.visibility === "public";

    const rows = eligible
      ? [{
          id: audio.id,
          audioRef: audio.audioRef,
          storageProvider: audio.storageProvider,
          storageKey: audio.storageKey,
          length: audio.length,
        }]
      : [];

    return {
      rows,
      rowCount: rows.length,
    };
  };

  return calls;
}

async function createApp(t) {
  const app = Fastify({ logger: false });

  t.after(async () => {
    await app.close();
  });

  app.register(audioRoutes);
  await app.ready();

  return app;
}

const audioFixture = {
  id: 5,
  audioRef: "https://example.com/audio.mp3",
  storageProvider: "cloudinary",
  storageKey: null,
  length: 42,
  userId: 7,
  cloudinaryPublicId: "internal-cloudinary-id",
};

test("returns only public-safe audio metadata", async (t) => {
  const calls = stubPublicAudio(audioFixture);
  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/audio/5",
  });

  assert.equal(response.statusCode, 200, response.body);

  const body = response.json();

  assert.equal(body.id, 5);
  assert.equal(
    body.audioRef,
    "https://example.com/audio.mp3"
  );
  assert.equal(body.length, 42);

  assert.equal("userId" in body, false);
  assert.equal("cloudinaryPublicId" in body, false);

  assert.equal(calls.length, 1);
});

test("returns 404 when audio has no public published post", async (t) => {
  const calls = stubPublicAudio(audioFixture, null);
  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/audio/5",
  });

  assert.equal(response.statusCode, 404);

  assert.deepEqual(response.json(), {
    error: "Audio Not Found",
  });

  assert.equal(calls.length, 1);
});

test("returns 400 for an invalid audio ID", async (t) => {
  const calls = stubPublicAudio(audioFixture);
  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/audio/not-an-id",
  });

  assert.equal(response.statusCode, 400);

  assert.deepEqual(response.json(), {
    error: "Bad Request",
  });

  assert.equal(calls.length, 0);
});

test("returns 400 for a non-positive audio ID", async (t) => {
  const calls = stubPublicAudio(audioFixture);
  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/audio/0",
  });

  assert.equal(response.statusCode, 400);
  assert.equal(calls.length, 0);
});

test("public audio remains accessible for anonymous posts", async (t) => {
  const calls = stubPublicAudio(audioFixture, {
    audioId: 5,
    status: "published",
    visibility: "public",
    isAnonymous: true,
  });

  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/audio/5",
  });

  assert.equal(response.statusCode, 200, response.body);
  assert.equal("userId" in response.json(), false);
  assert.equal(calls.length, 1);
});

test("audio belonging to private posts is inaccessible", async (t) => {
  const calls = stubPublicAudio(audioFixture, {
    audioId: 5,
    status: "published",
    visibility: "private",
    isAnonymous: false,
  });

  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/audio/5",
  });

  assert.equal(response.statusCode, 404);
  assert.equal(calls.length, 1);
});

test("audio belonging to unpublished posts is inaccessible", async (t) => {
  const calls = stubPublicAudio(audioFixture, {
    audioId: 5,
    status: "unpublished",
    visibility: "public",
    isAnonymous: false,
  });

  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/audio/5",
  });

  assert.equal(response.statusCode, 404);
  assert.equal(calls.length, 1);
});

test("nonexistent audio returns 404", async (t) => {
  const calls = stubPublicAudio(null);
  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/audio/5",
  });

  assert.equal(response.statusCode, 404);
  assert.equal(calls.length, 1);
});
