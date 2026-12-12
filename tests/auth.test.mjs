import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";
import argon2 from "argon2";
import { db } from "../src/prisma/db.ts";
import authPlugin from "../src/plugins/auth.ts";
import { authRoutes } from "../src/routes/auth.ts";

import "./helpers/jwt-secret.mjs";

const originalOrm = Object.getOwnPropertyDescriptor(db, "orm");

afterEach(() => {
  if (originalOrm) {
    Object.defineProperty(db, "orm", originalOrm);
  } else {
    delete db.orm;
  }
});

async function createApp() {
  const app = Fastify({ logger: false });
  app.register(authPlugin);
  app.register(authRoutes);
  await app.ready();
  return app;
}

function stubUserDatabase({
  existingUser = null,
  createdUser = null,
  createError = null,
} = {}) {
  const calls = [];

  Object.defineProperty(db, "orm", {
    configurable: true,
    writable: true,
    value: {
      public: {
        User: {
          select(...fields) {
            calls.push({ operation: "select", fields });
            return this;
          },
          where(predicate) {
            calls.push({ operation: "where", predicate });
            return this;
          },
          async first() {
            return existingUser;
          },
          async create(data) {
            calls.push({ operation: "create", data });

            if (createError) {
              throw createError;
            }

            return createdUser ?? {
              id: 7,
              ...data,
              verifiedStatus: false,
            };
          },
        },
      },
    },
  });

  return calls;
}

// TEST 1
test("registration returns public user fields but never the password hash", async () => {
  const passwordHash = await argon2.hash("test-password-12345");

  stubUserDatabase({
    existingUser: null,
    createdUser: {
      id: 7,
      username: "testuser",
      email: "test@example.com",
      password: passwordHash,
      verifiedStatus: false,
    },
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: {
        username: "testuser",
        email: "test@example.com",
        password: "test-password-12345",
      },
    });

    assert.equal(response.statusCode, 201, response.body);

    assert.deepEqual(response.json(), {
      id: 7,
      username: "testuser",
      email: "test@example.com",
      verifiedStatus: false,
    });

    assert.equal(response.body.includes(passwordHash), false);
    assert.equal("password" in response.json(), false);
  } finally {
    await app.close();
  }
});

// TEST 2
test("registration rejects an already registered email", async () => {
  stubUserDatabase({
    existingUser: {
      id: 7,
      email: "test@example.com",
      username: "testuser",
      password: "existing-hash",
    },
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: {
        username: "anotheruser",
        email: "test@example.com",
        password: "test-password-12345",
      },
    });

    assert.equal(response.statusCode, 409, response.body);
  } finally {
    await app.close();
  }
});

// TEST 3
test("login rejects an incorrect password", async () => {
  const passwordHash = await argon2.hash("correct-password");

  stubUserDatabase({
    existingUser: {
      id: 7,
      email: "test@example.com",
      username: "testuser",
      password: passwordHash,
    },
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "test@example.com",
        password: "wrong-password",
      },
    });

    assert.equal(response.statusCode, 401, response.body);

    assert.deepEqual(response.json(), {
      error: "Invalid email or password",
    });
  } finally {
    await app.close();
  }
});

// TEST 4
test("login returns a valid JWT for correct credentials", async () => {
  const passwordHash = await argon2.hash("correct-password");

  stubUserDatabase({
    existingUser: {
      id: 7,
      email: "test@example.com",
      username: "testuser",
      password: passwordHash,
    },
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "test@example.com",
        password: "correct-password",
      },
    });

    assert.equal(response.statusCode, 200, response.body);

    const { token } = response.json();

    assert.equal(typeof token, "string");

    const decoded = app.jwt.verify(token);

    assert.equal(decoded.userId, 7);
    assert.equal(decoded.username, "testuser");

    // Verify JWT timestamps
    assert.equal(typeof decoded.iat, "number");
    assert.equal(typeof decoded.exp, "number");

    // Verify the exact 24-hour token lifetime
    assert.equal(
      decoded.exp - decoded.iat,
      24 * 60 * 60
    );

    assert.equal("password" in decoded, false);
    assert.equal("email" in decoded, false);
  } finally {
    await app.close();
  }
});

// TEST 5
test("/auth/me requires authentication", async () => {
  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
    });

    assert.equal(response.statusCode, 401, response.body);
  } finally {
    await app.close();
  }
});

// TEST 6
test("/auth/me returns only the authenticated JWT payload", async () => {
  const app = await createApp();

  try {
    const token = app.jwt.sign({
      userId: 7,
      username: "testuser",
    });

    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    assert.equal(response.statusCode, 200, response.body);

    const { user } = response.json();

    assert.equal(user.userId, 7);
    assert.equal(user.username, "testuser");
    assert.equal(typeof user.iat, "number");
    assert.equal(typeof user.exp, "number");

    assert.equal("password" in user, false);
    assert.equal("email" in user, false);
  } finally {
    await app.close();
  }
});

// TEST 7
test("registration handles duplicate email after initial lookup succeeds", async () => {
  const calls = stubUserDatabase({
    existingUser: null,
    createError: Object.assign(
      new Error("Duplicate email"),
      {
        sqlState: "23505",
        constraint: "user_email_key",
      }
    ),
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: {
        username: "testuser",
        email: "test@example.com",
        password: "test-password-12345",
      },
    });

    assert.equal(response.statusCode, 409, response.body);

    assert.deepEqual(response.json(), {
      error: "User already exists",
    });

    assert.ok(
      calls.some((call) => call.operation === "create")
    );
  } finally {
    await app.close();
  }
});

// TEST 8
test("registration handles nested PostgreSQL unique constraint errors", async () => {
  stubUserDatabase({
    existingUser: null,
    createError: new Error("Database query failed", {
      cause: Object.assign(
        new Error("Duplicate username"),
        {
          code: "23505",
          constraint: "user_username_key",
        }
      ),
    }),
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: {
        username: "testuser",
        email: "test@example.com",
        password: "test-password-12345",
      },
    });

    assert.equal(response.statusCode, 409, response.body);

    assert.deepEqual(response.json(), {
      error: "Username already exists",
    });
  } finally {
    await app.close();
  }
});

// TEST 9
test("registration does not treat unexpected database errors as conflicts", async () => {
  stubUserDatabase({
    existingUser: null,
    createError: new Error("Database unavailable"),
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: {
        username: "testuser",
        email: "test@example.com",
        password: "test-password-12345",
      },
    });

    assert.equal(response.statusCode, 500, response.body);
  } finally {
    await app.close();
  }
});

// TEST 10
test("/auth/me rejects an expired JWT", async () => {
  const app = await createApp();

  try {
    const token = app.jwt.sign(
      {
        userId: 7,
        username: "testuser",
        iat: Math.floor(Date.now() / 1000) - 120,
      },
      {
        expiresIn: "1s",
      }
    );

    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    assert.equal(response.statusCode, 401, response.body);
  } finally {
    await app.close();
  }
});

// TEST 11
test("/auth/me accepts an unexpired JWT", async () => {
  const app = await createApp();

  try {
    const token = app.jwt.sign({
      userId: 7,
      username: "testuser",
    });

    const response = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    assert.equal(response.statusCode, 200, response.body);

    const { user } = response.json();

    assert.equal(user.userId, 7);
    assert.equal(user.username, "testuser");
    assert.equal(typeof user.exp, "number");

    assert.ok(
      user.exp > Math.floor(Date.now() / 1000)
    );
  } finally {
    await app.close();
  }
});