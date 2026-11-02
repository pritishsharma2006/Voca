
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";
import { db } from "../src/prisma/db.ts";
import { userRoutes } from "../src/routes/user.ts";
import authPlugin from "../src/plugins/auth.ts";

process.env.JWT_SECRET ??= "user-test-secret";

const originalOrm = Object.getOwnPropertyDescriptor(db, "orm");

afterEach(() => {
  if (originalOrm) {
    Object.defineProperty(db, "orm", originalOrm);
  } else {
    delete db.orm;
  }
});

function createUserQuery(user, calls = []) {
  return {
    select(...fields) {
      calls.push({ operation: "select", fields });
      return this;
    },
    where(predicate) {
      calls.push({ operation: "where", predicate });
      return this;
    },
    first: async () => user,
    all: async () => user,
  };
}

async function createApp() {
  const app = Fastify({ logger: false });

  app.register(authPlugin);
  app.register(userRoutes);

  await app.ready();
  return app;
}

test("public profile returns only id and username", async () => {
  const calls = [];

  Object.defineProperty(db, "orm", {
    configurable: true,
    value: {
      public: {
        User: createUserQuery(
          { id: 7, username: "testuser" },
          calls
        ),
      },
    },
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/users/7",
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), {
      id: 7,
      username: "testuser",
    });

    assert.ok(
      calls.some(
        (call) =>
          call.operation === "select" &&
          call.fields.includes("id") &&
          call.fields.includes("username") &&
          !call.fields.includes("email") &&
          !call.fields.includes("password"),
      ),
    );
  } finally {
    await app.close();
  }
});

test("profile update returns only id and username", async () => {
  const calls = [];

  const userQuery = {
    where(predicate) {
      calls.push({ operation: "where", predicate });
      return this;
    },
    async update(data) {
      calls.push({ operation: "update", data });
      return 1;
    },
    select(...fields) {
      calls.push({ operation: "select", fields });
      return this;
    },
    first: async () => ({
      id: 7,
      username: "updateduser",
    }),
  };

  Object.defineProperty(db, "orm", {
    configurable: true,
    value: {
      public: {
        User: userQuery,
      },
    },
  });

  const app = await createApp();

  try {
    const token = app.jwt.sign({
      userId: 7,
      username: "testuser",
    });

    const response = await app.inject({
      method: "PATCH",
      url: "/users/7",
      headers: {
        authorization: `Bearer ${token}`,
      },
      payload: {
        username: "updateduser",
      },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), {
      id: 7,
      username: "updateduser",
    });

    assert.ok(
      calls.some(
        (call) =>
          call.operation === "update" &&
          call.data.username === "updateduser",
      ),
    );
  } finally {
    await app.close();
  }
});

test("public user search returns only id and username", async () => {
  const calls = [];

  Object.defineProperty(db, "orm", {
    configurable: true,
    value: {
      public: {
        User: createUserQuery(
          [{ id: 7, username: "testuser" }],
          calls
        ),
      },
    },
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/users/search?q=testuser",
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), [
      {
        id: 7,
        username: "testuser",
      },
    ]);

    assert.ok(
      calls.some(
        (call) =>
          call.operation === "select" &&
          call.fields.includes("id") &&
          call.fields.includes("username") &&
          !call.fields.includes("email") &&
          !call.fields.includes("password"),
      ),
    );

    assert.ok(
      calls.some(
        (call) =>
          call.operation === "where" &&
          call.predicate.username === "testuser",
      ),
    );
  } finally {
    await app.close();
  }
});

test("public user search returns an empty array when no user matches", async () => {
  Object.defineProperty(db, "orm", {
    configurable: true,
    value: {
      public: {
        User: createUserQuery([]),
      },
    },
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/users/search?q=unknownuser",
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), []);
  } finally {
    await app.close();
  }
});

test("public user search rejects missing or invalid queries", async () => {
  const app = await createApp();

  try {
    const missingQuery = await app.inject({
      method: "GET",
      url: "/users/search",
    });

    const emptyQuery = await app.inject({
      method: "GET",
      url: "/users/search?q=%20%20",
    });

    const longQuery = await app.inject({
      method: "GET",
      url: `/users/search?q=${"a".repeat(31)}`,
    });

    assert.equal(missingQuery.statusCode, 400);
    assert.equal(emptyQuery.statusCode, 400);
    assert.equal(longQuery.statusCode, 400);
  } finally {
    await app.close();
  }
});