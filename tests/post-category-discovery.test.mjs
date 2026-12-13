import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";
import authPlugin from "../src/plugins/auth.ts";
import { postRoutes } from "../src/routes/post.ts";
import { db } from "../src/prisma/db.ts";

import "./helpers/jwt-secret.mjs";

const originalOrm = Object.getOwnPropertyDescriptor(db, "orm");

afterEach(() => {
  if (originalOrm) {
    Object.defineProperty(db, "orm", originalOrm);
  } else {
    delete db.orm;
  }
});

const posts = [
  {
    id: 1, userId: 42, audioId: 5,
    status: "published", visibility: "public",
    isAnonymous: true, categoryId: 1,
  },
  {
    id: 2, userId: 7, audioId: 6,
    status: "published", visibility: "public",
    isAnonymous: false, categoryId: 1,
  },
];

function stubCategoryFeed(categoryExists = true) {
  const authorQueries = [];

  Object.defineProperty(db, "orm", {
    configurable: true,
    writable: true,
    value: {
      public: {
        Category: {
          select() {
            return this;
          },

          where() {
            return this;
          },

          async first() {
            return categoryExists
              ? { id: 1, name: "Technology" }
              : null;
          },
        },

        Post: {
          select() {
            return this;
          },

          where(filter) {
            if (typeof filter === "function") {
              this.categoryMatches = filter({
                categories: {
                  some(callback) {
                    return callback({
                      categoryId: {
                        eq: (id) => id === 1,
                      },
                    });
                  },
                },
              });
            } else {
              this.filters = filter;
            }

            return this;
          },

          limit() {
            return this;
          },

          offset() {
            return this;
          },

          orderBy() {
            return this;
          },

          async all() {
            return posts.filter(
              (post) =>
                this.categoryMatches &&
                Object.entries(this.filters).every(
                  ([key, value]) => post[key] === value
                )
            );
          },
        },

        User: {
          select(...fields) {
            assert.deepEqual(fields, ["id", "username"]);
            return this;
          },

          where(predicate) {
            predicate({
              id: {
                in(ids) {
                  assert.deepEqual(ids, [7]);
                  authorQueries.push([...ids]);
                  return true;
                },
              },
            });

            return this;
          },

          async all() {
            return [
              {
                id: 7,
                username: "test-user",
              },
            ];
          },

          async first() {
            assert.fail(
              "Category feed must use batch author retrieval"
            );
          },
        },
      },
    },
  });

  return { authorQueries };
}

async function createApp() {
  const app = Fastify({ logger: false });
  app.register(authPlugin);
  app.register(postRoutes);
  await app.ready();
  return app;
}

async function createAuthenticatedApp() {
  const app = await createApp();
  const token = app.jwt.sign({
    userId: 7,
    username: "test-user",
  });
  return { app, token };
}

test("guest category feed returns anonymous posts only", async () => {
  stubCategoryFeed();
  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/categories/1/posts",
    });

    assert.equal(response.statusCode, 200);
    const body = response.json();

    assert.equal(body.posts.length, 1);
    assert.equal(body.posts[0].id, 1);
    assert.equal("userId" in body.posts[0], false);
    assert.equal("author" in body.posts[0], false);
  } finally {
    await app.close();
  }
});

test("authenticated category feed returns both post types", async () => {
  stubCategoryFeed();
  const { app, token } = await createAuthenticatedApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/categories/1/posts",
      headers: { authorization: `Bearer ${token}` },
    });

    assert.equal(response.statusCode, 200);
    const body = response.json();

    assert.equal(body.posts.length, 2);
    assert.equal("author" in body.posts[0], false);
    assert.deepEqual(body.posts[1].author, {
      id: 7,
      username: "test-user",
    });
    assert.equal("userId" in body.posts[1], false);
  } finally {
    await app.close();
  }
});

test("category feed rejects invalid category IDs", async () => {
  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/categories/invalid/posts",
    });

    assert.equal(response.statusCode, 400);
  } finally {
    await app.close();
  }
});

test("category feed returns 404 for nonexistent categories", async () => {
  stubCategoryFeed(false);
  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/categories/1/posts",
    });

    assert.equal(response.statusCode, 404);
  } finally {
    await app.close();
  }
});