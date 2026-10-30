
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";
import { db } from "../src/prisma/db.ts";
import { audioRoutes } from "../src/routes/audio.ts";

const originalOrm = Object.getOwnPropertyDescriptor(db, "orm");

afterEach(() => {
  if (originalOrm) {
    Object.defineProperty(db, "orm", originalOrm);
  } else {
    delete db.orm;
  }
});

function stubPublicAudio(audio) {
  const calls = [];

  const createQuery = (result) => ({
    select(...fields) {
      calls.push({ operation: "select", fields });
      return this;
    },
    where(predicate) {
      calls.push({ operation: "where", predicate });
      return this;
    },
    async first() {
      return result;
    },
  });

  Object.defineProperty(db, "orm", {
    configurable: true,
    writable: true,
    value: {
      public: {
        Post: createQuery(
          audio
            ? { id: 10 }
            : null
        ),
        Audio: createQuery(audio),
      },
    },
  });

  return calls;
}

async function createApp() {
  const app = Fastify({ logger: false });
  app.register(audioRoutes);
  await app.ready();
  return app;
}

test("returns only public-safe audio metadata", async () => {
  const calls = stubPublicAudio({
    id: 5,
    audioRef: "https://example.com/audio.mp3",
    length: 42,
  });
  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/audio/5",
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), {
      id: 5,
      audioRef: "https://example.com/audio.mp3",
      length: 42,
    });

    assert.ok(
      !("userId" in response.json()),
      "Public response must not expose the owner's userId",
    );
    assert.ok(
      !("cloudinaryPublicId" in response.json()),
      "Public response must not expose Cloudinary's internal public ID",
    );

    assert.ok(
      calls.some(
        (call) =>
          call.operation === "select" &&
          call.fields.includes("audioRef") &&
          !call.fields.includes("userId") &&
          !call.fields.includes("cloudinaryPublicId"),
      ),
      "Public audio query should select only safe metadata",
    );
  } finally {
    await app.close();
  }
});

test("returns 404 when audio has no public published post", async () => {
  stubPublicAudio(null);
  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/audio/5",
    });

    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.json(), {
      error: "Audio Not Found",
    });
  } finally {
    await app.close();
  }
});

test("returns 400 for an invalid audio ID", async () => {
  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/audio/not-an-id",
    });

    assert.equal(response.statusCode, 400);
    assert.deepEqual(response.json(), {
      error: "Bad Request",
    });
  } finally {
    await app.close();
  }
});

test("returns 400 for a non-positive audio ID", async () => {
  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/audio/0",
    });

    assert.equal(response.statusCode, 400);
  } finally {
    await app.close();
  }
});
