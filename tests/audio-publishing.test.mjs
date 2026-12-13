import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";

import { db } from "../src/prisma/db.ts";
import { pgPool } from "../src/config/postgres.ts";
import authPlugin from "../src/plugins/auth.ts";
import { audioRoutes } from "../src/routes/audio.ts";
import { postRoutes } from "../src/routes/post.ts";

import "./helpers/jwt-secret.mjs";

const originalOrm = Object.getOwnPropertyDescriptor(db, "orm");
const originalQuery = pgPool.query;

afterEach(() => {
  if (originalOrm) {
    Object.defineProperty(db, "orm", originalOrm);
  } else {
    delete db.orm;
  }

  pgPool.query = originalQuery;
});

test("audio moves from draft to attached post and cannot be published twice", async () => {
  const audios = [
    {
      id: 5,
      audioRef: "https://example.com/audio-5",
      cloudinaryPublicId: "voca/audio-5",
      length: 30,
      userId: 7,
    },
  ];

  const posts = [];
  pgPool.query = async (sql, params) => {
    assert.match(sql, /NOT EXISTS/i);
    assert.deepEqual(params, [7]);

    const [userId] = params;

    const rows = audios
      .filter((audio) =>
        audio.userId === userId &&
        !posts.some((post) => post.audioId === audio.id)
      )
      .map(({ id, audioRef, length }) => ({
        id,
        audioRef,
        length,
      }));

    return {
      rows,
      rowCount: rows.length,
    };
  };

  Object.defineProperty(db, "orm", {
    configurable: true,
    writable: true,
    value: {
      public: {
        Audio: {
          select() {
            return this;
          },
          where(condition) {
            this.condition = condition;
            return this;
          },
          async first() {
            return audios.find((audio) =>
              Object.entries(this.condition).every(
                ([key, value]) => audio[key] === value
              )
            ) ?? null;
          },
          async all() {
            return audios.filter((audio) => audio.userId === 7).map(
              ({ id, audioRef, length }) => ({ id, audioRef, length })
            );
          },
        },
        Post: {
          select() {
            return this;
          },
          where(condition) {
            this.condition = condition;
            return this;
          },
          async first() {
            return posts.find((post) =>
              Object.entries(this.condition).every(
                ([key, value]) => post[key] === value
              )
            ) ?? null;
          },
          async create(data) {
            const post = {
              id: posts.length + 1,
              ...data,
              likeCount: 0,
            };
            posts.push(post);
            return post;
          },
        },
        User: {
          select() {
            return this;
          },
          where() {
            return this;
          },
          async first() {
            return { id: 7, username: "test-user" };
          },
        },
      },
    },
  });

  const app = Fastify({ logger: false });
  app.register(authPlugin);
  app.register(audioRoutes);
  app.register(postRoutes);
  await app.ready();

  const token = app.jwt.sign({
    userId: 7,
    username: "test-user",
  });

  const headers = {
    authorization: `Bearer ${token}`,
  };

  try {
    const initialDrafts = await app.inject({
      method: "GET",
      url: "/audio/drafts",
      headers,
    });

    assert.equal(initialDrafts.statusCode, 200);
    assert.deepEqual(initialDrafts.json(), [
      { id: 5, audioRef: "https://example.com/audio-5", length: 30 },
    ]);

    const publishResponse = await app.inject({
      method: "POST",
      url: "/posts",
      headers,
      payload: {
        audioId: 5,
        status: "published",
        visibility: "public",
      },
    });

    assert.equal(publishResponse.statusCode, 201, publishResponse.body);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].audioId, 5);

    const remainingDrafts = await app.inject({
      method: "GET",
      url: "/audio/drafts",
      headers,
    });

    assert.equal(remainingDrafts.statusCode, 200);
    assert.deepEqual(remainingDrafts.json(), []);

    const duplicatePublish = await app.inject({
      method: "POST",
      url: "/posts",
      headers,
      payload: {
        audioId: 5,
        status: "published",
        visibility: "public",
      },
    });

    assert.equal(duplicatePublish.statusCode, 409);
    assert.equal(posts.length, 1);
  } finally {
    await app.close();
  }
});
