import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";

import { db } from "../src/prisma/db.ts";
import { pgPool } from "../src/config/postgres.ts";
import { userRoutes } from "../src/routes/user.ts";
import authPlugin from "../src/plugins/auth.ts";

import {
  getFollowers,
  getFollowing,
} from "../src/data/follow.ts";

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

function mockUsers(users, calls = []) {
  Object.defineProperty(db, "orm", {
    configurable: true,
    value: {
      public: {
        User: {
          select(...fields) {
            calls.push({ operation: "select", fields });
            return this;
          },

          where(predicate) {
            this.predicate = predicate;
            calls.push({ operation: "where", predicate });
            return this;
          },

          async first() {
            return users.find(
              (user) => user.id === this.predicate.id
            ) ?? null;
          },
        },
      },
    },
  });
}

function mockPostgres(rows, calls = []) {
  pgPool.query = async (sql, params) => {
    calls.push({ sql, params });

    return {
      rows,
      rowCount: rows.length,
    };
  };
}

async function createApp(t) {
  const app = Fastify({ logger: false });

  t.after(async () => {
    await app.close();
  });

  app.register(authPlugin);
  app.register(userRoutes);

  await app.ready();

  return app;
}

test("followers endpoint returns public user information using one JOIN query", async (t) => {
  const ormCalls = [];
  const sqlCalls = [];

  mockUsers([
    { id: 7, username: "target" },
  ], ormCalls);

  mockPostgres([
    { id: 12, username: "follower1" },
    { id: 15, username: "follower2" },
  ], sqlCalls);

  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/users/7/followers",
  });

  assert.equal(response.statusCode, 200);

  assert.deepEqual(response.json(), [
    { id: 12, username: "follower1" },
    { id: 15, username: "follower2" },
  ]);

  assert.equal(sqlCalls.length, 1);

  assert.deepEqual(sqlCalls[0].params, [7, 50]);

  assert.match(sqlCalls[0].sql, /INNER JOIN/i);
  assert.match(sqlCalls[0].sql, /ON u.id = f."followerId"/);
  assert.match(sqlCalls[0].sql, /WHERE f."followingId" = \$1/);

  assert.equal(
    ormCalls.filter((call) => call.operation === "where").length,
    1
  );
});

test("following endpoint returns public user information using one JOIN query", async (t) => {
  const ormCalls = [];
  const sqlCalls = [];

  mockUsers([
    { id: 7, username: "target" },
  ], ormCalls);

  mockPostgres([
    { id: 12, username: "following1" },
    { id: 15, username: "following2" },
  ], sqlCalls);

  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/users/7/following",
  });

  assert.equal(response.statusCode, 200);

  assert.deepEqual(response.json(), [
    { id: 12, username: "following1" },
    { id: 15, username: "following2" },
  ]);

  assert.equal(sqlCalls.length, 1);

  assert.deepEqual(sqlCalls[0].params, [7, 50]);

  assert.match(sqlCalls[0].sql, /INNER JOIN/i);
  assert.match(sqlCalls[0].sql, /ON u.id = f."followingId"/);
  assert.match(sqlCalls[0].sql, /WHERE f."followerId" = \$1/);

  assert.equal(
    ormCalls.filter((call) => call.operation === "where").length,
    1
  );
});

test("followers endpoint returns an empty array", async (t) => {
  const sqlCalls = [];

  mockUsers([{ id: 7, username: "target" }]);
  mockPostgres([], sqlCalls);

  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/users/7/followers",
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), []);
  assert.equal(sqlCalls.length, 1);
});

test("following endpoint returns an empty array", async (t) => {
  const sqlCalls = [];

  mockUsers([{ id: 7, username: "target" }]);
  mockPostgres([], sqlCalls);

  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/users/7/following",
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), []);
  assert.equal(sqlCalls.length, 1);
});

test("followers and following endpoints reject invalid user IDs", async (t) => {
  const ormCalls = [];
  const sqlCalls = [];

  mockUsers([], ormCalls);
  mockPostgres([], sqlCalls);

  const app = await createApp(t);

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

  assert.equal(ormCalls.length, 0);
  assert.equal(sqlCalls.length, 0);
});

test("followers endpoint returns 404 for nonexistent user", async (t) => {
  const sqlCalls = [];

  mockUsers([]);
  mockPostgres([], sqlCalls);

  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/users/999/followers",
  });

  assert.equal(response.statusCode, 404);

  assert.deepEqual(response.json(), {
    error: "User Not Found",
  });

  assert.equal(sqlCalls.length, 0);
});

test("following endpoint returns 404 for nonexistent user", async (t) => {
  const sqlCalls = [];

  mockUsers([]);
  mockPostgres([], sqlCalls);

  const app = await createApp(t);

  const response = await app.inject({
    method: "GET",
    url: "/users/999/following",
  });

  assert.equal(response.statusCode, 404);

  assert.deepEqual(response.json(), {
    error: "User Not Found",
  });

  assert.equal(sqlCalls.length, 0);
});

test("getFollowers supports a parameterized custom limit", async () => {
  const sqlCalls = [];

  mockPostgres([], sqlCalls);

  await getFollowers(7, 5);

  assert.equal(sqlCalls.length, 1);
  assert.deepEqual(sqlCalls[0].params, [7, 5]);
  assert.match(sqlCalls[0].sql, /LIMIT \$2/i);
});

test("getFollowing supports a parameterized custom limit", async () => {
  const sqlCalls = [];

  mockPostgres([], sqlCalls);

  await getFollowing(7, 10);

  assert.equal(sqlCalls.length, 1);
  assert.deepEqual(sqlCalls[0].params, [7, 10]);
  assert.match(sqlCalls[0].sql, /LIMIT \$2/i);
});

test("follow queries select only public user fields", async () => {
  const sqlCalls = [];

  mockPostgres([], sqlCalls);

  await getFollowers(7);
  await getFollowing(7);

  assert.equal(sqlCalls.length, 2);

  for (const call of sqlCalls) {
    assert.match(
      call.sql,
      /SELECT\s+u\.id,\s*u\.username\s+FROM/i
    );
  }
});

test("follow queries specify deterministic ordering", async () => {
  const sqlCalls = [];

  mockPostgres([], sqlCalls);

  await getFollowers(7);
  await getFollowing(7);

  assert.equal(sqlCalls.length, 2);

  for (const call of sqlCalls) {
    assert.match(call.sql, /ORDER BY f.id ASC/i);
  }
});

test("retrieving 50 followers requires only one data query", async () => {
  const sqlCalls = [];

  const users = Array.from(
    { length: 50 },
    (_, index) => ({
      id: index + 100,
      username: `follower${index}`,
    })
  );

  mockPostgres(users, sqlCalls);

  const result = await getFollowers(7);

  assert.equal(result.length, 50);
  assert.equal(sqlCalls.length, 1);
  assert.deepEqual(result, users);
});

test("retrieving 50 following users requires only one data query", async () => {
  const sqlCalls = [];

  const users = Array.from(
    { length: 50 },
    (_, index) => ({
      id: index + 100,
      username: `following${index}`,
    })
  );

  mockPostgres(users, sqlCalls);

  const result = await getFollowing(7);

  assert.equal(result.length, 50);
  assert.equal(sqlCalls.length, 1);
  assert.deepEqual(result, users);
});
