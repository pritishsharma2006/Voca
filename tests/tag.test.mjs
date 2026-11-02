import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";
import { db } from "../src/prisma/db.ts";
import authPlugin from "../src/plugins/auth.ts";
import { tagRoutes } from "../src/routes/tag.ts";

const originalOrm = Object.getOwnPropertyDescriptor(db, "orm");

afterEach(() => {
  if (originalOrm) {
    Object.defineProperty(db, "orm", originalOrm);
  } else {
    delete db.orm;
  }
});

function stubTags(tags) {
  Object.defineProperty(db, "orm", {
    configurable: true,
    writable: true,
    value: {
      public: {
        Tag: {
          select() {
            return this;
          },
          async all() {
            return tags;
          },
        },
      },
    },
  });
}

test("returns all tags publicly without authentication", async () => {
  const tags = [
    { id: 1, name: "Technology" },
    { id: 2, name: "Education" },
  ];

  stubTags(tags);

  const app = Fastify({ logger: false });
  app.register(authPlugin);
  app.register(tagRoutes);
  await app.ready();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/tags",
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), tags);
  } finally {
    await app.close();
  }
});