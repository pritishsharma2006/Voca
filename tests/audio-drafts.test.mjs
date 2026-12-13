import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";

import { pgPool } from "../src/config/postgres.ts";
import authPlugin from "../src/plugins/auth.ts";
import { audioRoutes } from "../src/routes/audio.ts";
import { getDraftAudios } from "../src/data/audio.ts";

import "./helpers/jwt-secret.mjs";

const originalQuery = pgPool.query;

afterEach(() => {
  pgPool.query = originalQuery;
});

function mockPostgres(rows, calls = []) {
  pgPool.query = async (sql, params) => {
    calls.push({ sql, params });

    return {
      rows,
      rowCount: rows.length,
    };
  };
}

async function createApp(t, userId = 7) {
  const app = Fastify({ logger: false });

  t.after(async () => {
    await app.close();
  });

  app.register(authPlugin);
  app.register(audioRoutes);

  await app.ready();

  const token = app.jwt.sign({
    userId,
    username: "test-user",
  });

  return { app, token };
}

test("GET /audio/drafts requires authentication", async (t) => {
  const calls = [];

  mockPostgres([], calls);

  const { app } = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/audio/drafts",
  });

  assert.equal(response.statusCode, 401);
  assert.equal(calls.length, 0);
});

test("GET /audio/drafts returns drafts using one query", async (t) => {
  const calls = [];

  mockPostgres([
    { id: 1, audioRef: "audio-1", length: 30 },
  ], calls);

  const { app, token } = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/audio/drafts",
    headers: {
      authorization: `Bearer ${token}`,
    },
  });

  assert.equal(response.statusCode, 200);

  assert.deepEqual(response.json(), [
    { id: 1, audioRef: "audio-1", length: 30 },
  ]);

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params, [7]);

  assert.match(
    calls[0].sql,
    /WHERE a\."userId" = \$1/i
  );

  assert.match(calls[0].sql, /NOT EXISTS/i);

  assert.match(
    calls[0].sql,
    /p\."audioId" = a\.id/i
  );
});

test("GET /audio/drafts returns an empty array", async (t) => {
  const calls = [];

  mockPostgres([], calls);

  const { app, token } = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/audio/drafts",
    headers: {
      authorization: `Bearer ${token}`,
    },
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), []);
  assert.equal(calls.length, 1);
});

test("draft query uses the authenticated user's ID", async (t) => {
  const calls = [];

  mockPostgres([], calls);

  const { app, token } = await createApp(t, 42);

  const response = await app.inject({
    method: "GET",
    url: "/audio/drafts",
    headers: {
      authorization: `Bearer ${token}`,
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params, [42]);
});

test("draft query selects only required audio fields", async () => {
  const calls = [];

  mockPostgres([], calls);

  await getDraftAudios(7);

  assert.equal(calls.length, 1);

  assert.match(
    calls[0].sql,
    /SELECT\s+a\.id,\s*a\."audioRef",\s*a\.length\s+FROM/i
  );
});

test("draft query excludes attachments regardless of post status or visibility", async () => {
  const calls = [];

  mockPostgres([], calls);

  await getDraftAudios(7);

  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /NOT EXISTS/i);

  assert.match(
    calls[0].sql,
    /WHERE p\."audioId" = a\.id\s*\)/i
  );

  assert.doesNotMatch(calls[0].sql, /status/i);
  assert.doesNotMatch(calls[0].sql, /visibility/i);
});

test("retrieving 100 drafts requires only one query", async () => {
  const calls = [];

  const audios = Array.from(
    { length: 100 },
    (_, index) => ({
      id: index + 1,
      audioRef: `audio-${index + 1}`,
      length: 30,
    })
  );

  mockPostgres(audios, calls);

  const result = await getDraftAudios(7);

  assert.equal(result.length, 100);
  assert.equal(calls.length, 1);
  assert.deepEqual(result, audios);
});

test("draft retrieval preserves nullable audio references", async () => {
  const calls = [];

  mockPostgres([
    { id: 1, audioRef: null, length: 30 },
  ], calls);

  const result = await getDraftAudios(7);

  assert.deepEqual(result, [
    { id: 1, audioRef: null, length: 30 },
  ]);

  assert.equal(calls.length, 1);
});
