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

function makePost(id, userId, isAnonymous = false) {
  return {
    id,
    userId,
    audioId: id + 100,
    status: "published",
    visibility: "public",
    isAnonymous,
  };
}

function stubFeed(posts, authors = []) {
  const queries = {
    posts: 0,
    authors: 0,
    authorIds: [],
  };

  let filters = {};
  let limit = Infinity;
  let offset = 0;
  let requestedIds = [];

  Object.defineProperty(db, "orm", {
    configurable: true,
    writable: true,
    value: {
      public: {
        Post: {
          select() {
            return this;
          },

          where(value) {
            filters = value;
            return this;
          },

          limit(value) {
            limit = value;
            return this;
          },

          offset(value) {
            offset = value;
            return this;
          },

          orderBy() {
            return this;
          },

          async all() {
            queries.posts++;

            return posts
              .filter((post) =>
                Object.entries(filters).every(
                  ([key, value]) => post[key] === value
                )
              )
              .slice(offset, offset + limit);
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
                  requestedIds = [...ids];
                  return true;
                },
              },
            });

            return this;
          },

          async all() {
            queries.authors++;
            queries.authorIds.push([...requestedIds]);

            return authors.filter((author) =>
              requestedIds.includes(author.id)
            );
          },

          async first() {
            assert.fail(
              "Individual author lookup must not be used"
            );
          },
        },
      },
    },
  });

  return queries;
}

async function fetchFeed(t, {
  authenticated = true,
  url = "/posts",
} = {}) {
  const app = Fastify({ logger: false });

  t.after(async () => {
    await app.close();
  });

  app.register(authPlugin);
  app.register(postRoutes);

  await app.ready();

  const headers = {};

  if (authenticated) {
    const token = app.jwt.sign({
      userId: 7,
      username: "test-user",
    });

    headers.authorization = `Bearer ${token}`;
  }

  const response = await app.inject({
    method: "GET",
    url,
    headers,
  });

  assert.equal(response.statusCode, 200, response.body);

  return response.json();
}

test("ten posts require only one batch author query", async (t) => {
  const posts = Array.from(
    { length: 10 },
    (_, i) => makePost(i + 1, i + 1)
  );

  const authors = Array.from(
    { length: 10 },
    (_, i) => ({
      id: i + 1,
      username: `user-${i + 1}`,
    })
  );

  const queries = stubFeed(posts, authors);

  const result = await fetchFeed(t);

  assert.equal(result.posts.length, 10);
  assert.equal(queries.posts, 1);
  assert.equal(queries.authors, 1);

  assert.deepEqual(
    queries.authorIds[0],
    authors.map((author) => author.id)
  );
});

test("repeated author IDs are deduplicated", async (t) => {
  const queries = stubFeed(
    [
      makePost(1, 7),
      makePost(2, 7),
      makePost(3, 7),
      makePost(4, 8),
    ],
    [
      { id: 7, username: "user-seven" },
      { id: 8, username: "user-eight" },
    ]
  );

  const result = await fetchFeed(t);

  assert.equal(result.posts.length, 4);
  assert.equal(queries.authors, 1);
  assert.deepEqual(queries.authorIds, [[7, 8]]);

  assert.deepEqual(
    result.posts[0].author,
    result.posts[1].author
  );

  assert.deepEqual(
    result.posts[1].author,
    result.posts[2].author
  );
});

test("anonymous author IDs are excluded from batch lookup", async (t) => {
  const queries = stubFeed(
    [
      makePost(1, 42, true),
      makePost(2, 7),
      makePost(3, 99, true),
    ],
    [{ id: 7, username: "user-seven" }]
  );

  const result = await fetchFeed(t);

  assert.deepEqual(queries.authorIds, [[7]]);

  assert.equal("author" in result.posts[0], false);
  assert.equal("author" in result.posts[2], false);

  for (const post of result.posts) {
    assert.equal("userId" in post, false);
  }
});

test("entirely anonymous feed executes zero author queries", async (t) => {
  const queries = stubFeed([
    makePost(1, 42, true),
    makePost(2, 99, true),
  ]);

  const result = await fetchFeed(t);

  assert.equal(result.posts.length, 2);
  assert.equal(queries.posts, 1);
  assert.equal(queries.authors, 0);
  assert.deepEqual(queries.authorIds, []);
});

test("guest feed executes zero author queries", async (t) => {
  const queries = stubFeed([
    makePost(1, 42, true),
    makePost(2, 7),
  ]);

  const result = await fetchFeed(t, {
    authenticated: false,
  });

  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].isAnonymous, true);
  assert.equal(queries.authors, 0);
});

test("empty feed executes zero author queries", async (t) => {
  const queries = stubFeed([]);

  const result = await fetchFeed(t);

  assert.deepEqual(result.posts, []);
  assert.equal(result.hasMore, false);
  assert.equal(queries.posts, 1);
  assert.equal(queries.authors, 0);
});

test("missing author is represented as null", async (t) => {
  const queries = stubFeed([
    makePost(1, 999),
  ]);

  const result = await fetchFeed(t);

  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].author, null);
  assert.equal("userId" in result.posts[0], false);
  assert.equal(queries.authors, 1);
});

test("batch transformation preserves post ordering", async (t) => {
  stubFeed(
    [
      makePost(9, 7),
      makePost(3, 8),
      makePost(6, 7),
    ],
    [
      { id: 8, username: "user-eight" },
      { id: 7, username: "user-seven" },
    ]
  );

  const result = await fetchFeed(t);

  assert.deepEqual(
    result.posts.map((post) => post.id),
    [9, 3, 6]
  );

  assert.deepEqual(
    result.posts.map((post) => post.author.id),
    [7, 8, 7]
  );
});

test("pagination excludes lookahead post authors from batch lookup", async (t) => {
  const queries = stubFeed(
    [
      makePost(1, 7),
      makePost(2, 8),
      makePost(3, 9),
    ],
    [
      { id: 7, username: "user-seven" },
      { id: 8, username: "user-eight" },
      { id: 9, username: "user-nine" },
    ]
  );

  const result = await fetchFeed(t, {
    url: "/posts?limit=2&offset=0",
  });

  assert.equal(result.posts.length, 2);
  assert.equal(result.hasMore, true);
  assert.deepEqual(queries.authorIds, [[7, 8]]);
});

test("author response contains only public fields", async (t) => {
  stubFeed(
    [makePost(1, 7)],
    [
      {
        id: 7,
        username: "user-seven",
        email: "private@example.test",
        password: "private-password",
        role: "USER",
      },
    ]
  );

  const result = await fetchFeed(t);

  assert.deepEqual(result.posts[0].author, {
    id: 7,
    username: "user-seven",
  });

  assert.equal("userId" in result.posts[0], false);
});
