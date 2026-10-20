import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";
import { db } from "../src/prisma/db.ts";
import authPlugin from "../src/plugins/auth.ts";
import { postRoutes } from "../src/routes/post.ts";

process.env.JWT_SECRET ??= "post-delete-test-secret";

const originalOrm = Object.getOwnPropertyDescriptor(db, "orm");

afterEach(() => {
  if (originalOrm) {
    Object.defineProperty(db, "orm", originalOrm);
  } else {
    delete db.orm;
  }
});

function stubPostRead(post) {
  Object.defineProperty(db, "orm", {
    configurable: true,
    writable: true,
    value: {
      public: {
        Post: {
          select() {
            return this;
          },
          where() {
            return this;
          },
          async first() {
            return post;
          },
        },
      },
    },
  });
}

function createTransactionClient(deleted, reportIds = []) {
  const createModel = (name) => ({
    select() {
      return this;
    },
    where(predicate) {
      if (typeof predicate === "function") {
        predicate({ reportId: { in: (ids) => ({ reportIds: ids }) } });
        this.predicate = { reportIds };
      } else {
        this.predicate = predicate;
      }
      return this;
    },
    async first() {
      return name === "Post" ? { id: 1 } : null;
    },
    async all() {
      return name === "Report" ? reportIds.map((id) => ({ id })) : [];
    },
    async delete() {
      deleted.push({ model: name, predicate: this.predicate });
    },
  });

  return {
    orm: {
      public: Object.fromEntries(
        [
          "Post",
          "Comment",
          "Bookmark",
          "Reshare",
          "PostCategory",
          "PostTag",
          "Report",
          "ModerationAction",
        ].map((name) => [name, createModel(name)]),
      ),
    },
  };
}

async function createPostApp(userId) {
  const app = Fastify({ logger: false });
  app.register(authPlugin);
  app.register(postRoutes);
  await app.ready();
  return {
    app,
    token: app.jwt.sign({ userId, username: "test-user" }),
  };
}

test("deletes dependents and preserves Audio on successful owner deletion", async (t) => {
  stubPostRead({ id: 1, userId: 7 });
  const deleted = [];
  t.mock.method(db, "transaction", async (callback) =>
    callback(createTransactionClient(deleted, [31, 32])),
  );
  const { app, token } = await createPostApp(7);

  try {
    const response = await app.inject({
      method: "DELETE",
      url: "/posts/1",
      headers: { authorization: `Bearer ${token}` },
    });

    assert.equal(response.statusCode, 204, response.body);
    assert.deepEqual(
      deleted.map(({ model }) => model),
      [
        "ModerationAction",
        "Comment",
        "Bookmark",
        "Reshare",
        "PostCategory",
        "PostTag",
        "Report",
        "Post",
      ],
    );
    assert.deepEqual(deleted[0].predicate, { reportIds: [31, 32] });
    assert.ok(deleted.every(({ model }) => model !== "Audio"));
  } finally {
    await app.close();
  }
});

test("returns 404 when the post does not exist", async (t) => {
  stubPostRead(null);
  const transaction = t.mock.method(db, "transaction");
  const { app, token } = await createPostApp(7);

  try {
    const response = await app.inject({
      method: "DELETE",
      url: "/posts/1",
      headers: { authorization: `Bearer ${token}` },
    });

    assert.equal(response.statusCode, 404, response.body);
    assert.equal(transaction.mock.callCount(), 0);
  } finally {
    await app.close();
  }
});

test("returns 400 for an invalid post ID", async (t) => {
  const transaction = t.mock.method(db, "transaction");
  const { app, token } = await createPostApp(7);

  try {
    const response = await app.inject({
      method: "DELETE",
      url: "/posts/not-an-id",
      headers: { authorization: `Bearer ${token}` },
    });

    assert.equal(response.statusCode, 400);
    assert.equal(transaction.mock.callCount(), 0);
  } finally {
    await app.close();
  }
});

test("returns 403 when another user owns the post", async (t) => {
  stubPostRead({ id: 1, userId: 8 });
  const transaction = t.mock.method(db, "transaction");
  const { app, token } = await createPostApp(7);

  try {
    const response = await app.inject({
      method: "DELETE",
      url: "/posts/1",
      headers: { authorization: `Bearer ${token}` },
    });

    assert.equal(response.statusCode, 403);
    assert.equal(transaction.mock.callCount(), 0);
  } finally {
    await app.close();
  }
});
