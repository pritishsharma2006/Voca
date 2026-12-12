import "dotenv/config";
import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";

// Protect the main database
const databaseUrl = new URL(process.env.DATABASE_URL);

assert.equal(databaseUrl.pathname, "/voca_outbox_test");

assert.ok(
  ["localhost", "127.0.0.1"].includes(databaseUrl.hostname)
);

import "./helpers/jwt-secret.mjs";

const { pgPool } = await import(
  "../src/config/postgres.ts"
);

const { default: authPlugin } = await import(
  "../src/plugins/auth.ts"
);

const { authRoutes } = await import(
  "../src/routes/auth.ts"
);

const { userRoutes } = await import(
  "../src/routes/user.ts"
);

const suffix = randomUUID()
  .replaceAll("-", "")
  .slice(0, 12);

const testEmails = new Set();

const app = Fastify({ logger: false });

before(async () => {
  app.register(authPlugin);
  app.register(authRoutes);
  app.register(userRoutes);

  await app.ready();
});

after(async () => {
  try {
    await app.close();
  } finally {
    try {
      await pgPool.query(
        `DELETE FROM public."user"
         WHERE email = ANY($1::text[])`,
        [[...testEmails]]
      );
    } finally {
      await pgPool.end();
    }
  }
});

function credentials(label) {
  const username = `${label}_${suffix}`;
  const email = `${username}@example.com`;

  testEmails.add(email);

  return {
    username,
    email,
    password: "integration-password-12345",
  };
}

async function register(payload) {
  return app.inject({
    method: "POST",
    url: "/auth/register",
    payload,
  });
}

async function countUsersByEmail(email) {
  const result = await pgPool.query(
    `SELECT COUNT(*)::int AS count
     FROM public."user"
     WHERE email = $1`,
    [email]
  );

  return result.rows[0].count;
}

// TEST 1
test("registration rejects an existing email", async () => {
  const first = credentials("email_a");
  const second = credentials("email_b");

  const created = await register(first);

  assert.equal(created.statusCode, 201, created.body);

  const duplicate = await register({
    ...second,
    email: first.email,
  });

  assert.equal(duplicate.statusCode, 409, duplicate.body);

  assert.deepEqual(duplicate.json(), {
    error: "User already exists",
  });

  assert.equal(
    await countUsersByEmail(first.email),
    1
  );
});

// TEST 2
test("registration rejects an existing username", async () => {
  const first = credentials("name_a");
  const second = credentials("name_b");

  const created = await register(first);

  assert.equal(created.statusCode, 201, created.body);

  const duplicate = await register({
    ...second,
    username: first.username,
  });

  assert.equal(duplicate.statusCode, 409, duplicate.body);

  assert.deepEqual(duplicate.json(), {
    error: "Username already exists",
  });

  assert.equal(
    await countUsersByEmail(second.email),
    0
  );
});

// TEST 3
test("concurrent registrations with the same email create only one user", async () => {
  const first = credentials("race_email_a");
  const second = credentials("race_email_b");

  const responses = await Promise.all([
    register(first),
    register({
      ...second,
      email: first.email,
    }),
  ]);

  const statusCodes = responses
    .map((response) => response.statusCode)
    .sort((a, b) => a - b);

  assert.deepEqual(
    statusCodes,
    [201, 409],
    responses.map((response) => response.body).join("\n")
  );

  assert.equal(
    await countUsersByEmail(first.email),
    1
  );
});

// TEST 4
test("concurrent registrations with the same username create only one user", async () => {
  const first = credentials("race_name_a");
  const second = credentials("race_name_b");

  const responses = await Promise.all([
    register(first),
    register({
      ...second,
      username: first.username,
    }),
  ]);

  const statusCodes = responses
    .map((response) => response.statusCode)
    .sort((a, b) => a - b);

  assert.deepEqual(
    statusCodes,
    [201, 409],
    responses.map((response) => response.body).join("\n")
  );

  const result = await pgPool.query(
    `SELECT COUNT(*)::int AS count
     FROM public."user"
     WHERE username = $1`,
    [first.username]
  );

  assert.equal(result.rows[0].count, 1);
});

// TEST 5
test("profile update rejects a username occupied by another user", async () => {
  const first = credentials("profile_a");
  const second = credentials("profile_b");

  const firstResponse = await register(first);
  const secondResponse = await register(second);

  assert.equal(
    firstResponse.statusCode,
    201,
    firstResponse.body
  );

  assert.equal(
    secondResponse.statusCode,
    201,
    secondResponse.body
  );

  const secondUser = secondResponse.json();

  const token = app.jwt.sign({
    userId: secondUser.id,
    username: secondUser.username,
  });

  const response = await app.inject({
    method: "PATCH",
    url: `/users/${secondUser.id}`,
    headers: {
      authorization: `Bearer ${token}`,
    },
    payload: {
      username: first.username,
    },
  });

  assert.equal(response.statusCode, 409, response.body);

  assert.deepEqual(response.json(), {
    error: "Username already exists",
  });

  const result = await pgPool.query(
    `SELECT username
     FROM public."user"
     WHERE id = $1`,
    [secondUser.id]
  );

  // Verify the failed update did not modify the user
  assert.equal(
    result.rows[0].username,
    second.username
  );
});