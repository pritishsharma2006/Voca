import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";

import { db } from "../src/prisma/db.ts";
import authPlugin from "../src/plugins/auth.ts";
import { audioRoutes } from "../src/routes/audio.ts";

process.env.JWT_SECRET ??= "audio-drafts-test-secret";

const originalOrm = Object.getOwnPropertyDescriptor(db, "orm");

afterEach(() => {
  if (originalOrm) {
    Object.defineProperty(db, "orm", originalOrm);
  }
});

async function createApp(userId = 7) {
  const app = Fastify({ logger: false });

  app.register(authPlugin);
  app.register(audioRoutes);

  await app.ready();

  const token = app.jwt.sign({
    userId,
    username: "test-user",
  });

  return { app, token };
}

test("GET /audio/drafts requires authentication", async () => {
  const { app } = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/audio/drafts",
    });

    assert.equal(response.statusCode, 401);
  } finally {
    await app.close();
  }
});

test("GET /audio/drafts returns only the authenticated user's unattached audio", async () => {
  const selectedFields = [];

  Object.defineProperty(db, "orm", {
    configurable: true,
    value: {
      public: {
        Audio: {
          select(...fields) {
            selectedFields.push(...fields);

            return {
              where(condition) {
                assert.deepEqual(condition, { userId: 7 });

                return {
                  async all() {
                    return [
                      { id: 1, audioRef: "audio-1", length: 30 },
                      { id: 2, audioRef: "audio-2", length: 45 },
                    ];
                  },
                };
              },
            };
          },
        },
        Post: {
          select() {
            return {
              where(condition) {
                return {
                  async first() {
                    return condition.audioId === 1
                      ? null
                      : { id: 10 };
                  },
                };
              },
            };
          },
        },
      },
    },
  });

  const { app, token } = await createApp();

  try {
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

    assert.deepEqual(selectedFields, ["id", "audioRef", "length"]);
  } finally {
    await app.close();
  }
});

test("GET /audio/drafts returns an empty array when the user has no audio", async () => {
  Object.defineProperty(db, "orm", {
    configurable: true,
    value: {
      public: {
        Audio: {
          select() {
            return {
              where() {
                return {
                  async all() {
                    return [];
                  },
                };
              },
            };
          },
        },
      },
    },
  });

  const { app, token } = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/audio/drafts",
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), []);
  } finally {
    await app.close();
  }
});