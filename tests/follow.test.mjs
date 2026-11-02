
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";
import { db } from "../src/prisma/db.ts";
import { userRoutes } from "../src/routes/user.ts";
import authPlugin from "../src/plugins/auth.ts";

process.env.JWT_SECRET ??= "follow-test-secret";

const originalOrm = Object.getOwnPropertyDescriptor(db, "orm");

afterEach(() => {
  if (originalOrm) {
    Object.defineProperty(db, "orm", originalOrm);
  } else {
    delete db.orm;
  }
});

function createUserQuery(users, calls = []) {
  let predicate = {};

  return {
    select(...fields) {
      calls.push({ operation: "select", fields });
      return this;
    },
    where(value) {
      predicate = value;
      calls.push({ operation: "where", predicate: value });
      return this;
    },
    first: async () =>
      users.find((user) =>
        Object.entries(predicate).every(
          ([key, value]) => user[key] === value
        )
      ) ?? null,
  };
}

function createFollowQuery(follows, calls = []) {
  let predicate = {};

  return {
    select(...fields) {
      calls.push({ operation: "select", fields });
      return this;
    },
    where(value) {
      predicate = value;
      calls.push({ operation: "where", predicate: value });
      return this;
    },
    limit(value) {
      calls.push({ operation: "limit", value });
      return this;
    },
    all: async () =>
      follows.filter((follow) =>
        Object.entries(predicate).every(
          ([key, value]) => follow[key] === value
        )
      ),
  };
}

async function createApp() {
  const app = Fastify({ logger: false });

  app.register(authPlugin);
  app.register(userRoutes);

  await app.ready();
  return app;
}

test("get user followers returns public user information", async () => {
  const calls = [];

  Object.defineProperty(db, "orm", {
    configurable: true,
    value: {
      public: {
        User: createUserQuery([
          { id: 7, username: "target" },
          { id: 12, username: "follower1" },
          { id: 15, username: "follower2" },
        ], calls),
        Follow: createFollowQuery([
          { followerId: 12, followingId: 7 },
          { followerId: 15, followingId: 7 },
        ], calls),
      },
    },
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/users/7/followers",
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), [
      { id: 12, username: "follower1" },
      { id: 15, username: "follower2" },
    ]);

    assert.ok(
      calls.some(
        (call) =>
          call.operation === "where" &&
          call.predicate.followingId === 7
      )
    );
  } finally {
    await app.close();
  }
});

test("get user following returns public user information", async () => {
  const calls = [];

  Object.defineProperty(db, "orm", {
    configurable: true,
    value: {
      public: {
        User: createUserQuery([
          { id: 7, username: "target" },
          { id: 12, username: "following1" },
          { id: 15, username: "following2" },
        ], calls),
        Follow: createFollowQuery([
          { followerId: 7, followingId: 12 },
          { followerId: 7, followingId: 15 },
        ], calls),
      },
    },
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/users/7/following",
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), [
      { id: 12, username: "following1" },
      { id: 15, username: "following2" },
    ]);

    assert.ok(
      calls.some(
        (call) =>
          call.operation === "where" &&
          call.predicate.followerId === 7
      )
    );
  } finally {
    await app.close();
  }
});

test("followers endpoint returns an empty array when user has no followers", async () => {
  Object.defineProperty(db, "orm", {
    configurable: true,
    value: {
      public: {
        User: createUserQuery([
          { id: 7, username: "target" },
        ]),
        Follow: createFollowQuery([]),
      },
    },
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/users/7/followers",
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), []);
  } finally {
    await app.close();
  }
});

test("following endpoint returns an empty array when user follows nobody", async () => {
  Object.defineProperty(db, "orm", {
    configurable: true,
    value: {
      public: {
        User: createUserQuery([
          { id: 7, username: "target" },
        ]),
        Follow: createFollowQuery([]),
      },
    },
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/users/7/following",
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), []);
  } finally {
    await app.close();
  }
});

test("followers and following endpoints reject invalid user IDs", async () => {
  const app = await createApp();

  try {
    const invalidId = await app.inject({
      method: "GET",
      url: "/users/abc/followers",
    });

    const zeroId = await app.inject({
      method: "GET",
      url: "/users/0/following",
    });

    assert.equal(invalidId.statusCode, 400);
    assert.equal(zeroId.statusCode, 400);
  } finally {
    await app.close();
  }
});

test("followers endpoint returns 404 for nonexistent user", async () => {
  Object.defineProperty(db, "orm", {
    configurable: true,
    value: {
      public: {
        User: createUserQuery([]),
        Follow: createFollowQuery([]),
      },
    },
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/users/999/followers",
    });

    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.json(), {
      error: "User Not Found",
    });
  } finally {
    await app.close();
  }
});