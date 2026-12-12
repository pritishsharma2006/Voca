import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const databaseUrl = new URL(process.env.DATABASE_URL);

assert.equal(
  databaseUrl.pathname,
  "/voca_outbox_test"
);

assert.ok(
  ["localhost", "127.0.0.1"].includes(
    databaseUrl.hostname
  )
);

const { createUser, updateUser } = await import(
  "../../src/data/user.ts"
);

const { pgPool } = await import(
  "../../src/config/postgres.ts"
);

const suffix = randomUUID()
  .replaceAll("-", "")
  .slice(0, 12);

const username1 = `test_a_${suffix}`;
const username2 = `test_b_${suffix}`;
const username3 = `test_c_${suffix}`;

const email1 = `${username1}@example.com`;
const email2 = `${username2}@example.com`;
const email3 = `${username3}@example.com`;

const password = "disposable-test-value";

async function inspectError(label, operation) {
  console.log(`\n--- ${label} ---`);

  try {
    await operation();
  } catch (error) {
    console.dir(error, {
      depth: 6,
      showHidden: true,
    });

    return;
  }

  throw new Error(
    `Expected unique constraint violation: ${label}`
  );
}

try {
  const user1 = await createUser(
    username1,
    email1,
    password
  );

  const user2 = await createUser(
    username2,
    email2,
    password
  );

  console.log("Test users created:", {
    user1: user1.id,
    user2: user2.id,
  });

  await inspectError(
    "Duplicate email",
    () => createUser(username3, email1, password)
  );

  await inspectError(
    "Duplicate username",
    () => createUser(username1, email3, password)
  );

  await inspectError(
    "Duplicate username during profile update",
    () => updateUser(user2.id, username1)
  );

} finally {
  try {
    await pgPool.query(
      `DELETE FROM public."user"
       WHERE email = ANY($1::text[])`,
      [[email1, email2, email3]]
    );

    console.log("\nTest users cleaned up.");
  } finally {
    await pgPool.end();
  }
}