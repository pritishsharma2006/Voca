import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";
import { db } from "../src/prisma/db.ts";
import authPlugin from "../src/plugins/auth.ts";
import { categoryRoutes } from "../src/routes/category.ts";

const originalOrm = Object.getOwnPropertyDescriptor(db, "orm");

afterEach(() => {
  if (originalOrm) {
    Object.defineProperty(db, "orm", originalOrm);
  } else {
    delete db.orm;
  }
});

function stubCategories(categories) {
  Object.defineProperty(db, "orm", {
    configurable: true,
    writable: true,
    value: {
      public: {
        Category: {
          select() {
            return this;
          },
          async all() {
            return categories;
          },
        },
      },
    },
  });
}

test("returns all categories publicly without authentication", async () => {
  const categories = [
    { id: 1, name: "Technology" },
    { id: 2, name: "Stories" },
  ];

  stubCategories(categories);

  const app = Fastify({ logger: false });
  app.register(authPlugin);
  app.register(categoryRoutes);
  await app.ready();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/categories",
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), categories);
  } finally {
    await app.close();
  }
});