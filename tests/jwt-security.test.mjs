import assert from "node:assert/strict";
import { test, afterEach } from "node:test";
import { randomBytes, createHmac } from "node:crypto";
import Fastify from "fastify";

import authPlugin from "../src/plugins/auth.ts";
import { authenticate } from "../src/plugins/authenticate.ts";

const originalSecret = process.env.JWT_SECRET;

const validSecret = randomBytes(32).toString("hex");

afterEach(() => {
  if (originalSecret === undefined) {
    delete process.env.JWT_SECRET;
  } else {
    process.env.JWT_SECRET = originalSecret;
  }
});

async function assertStartupRejected(secret, pattern) {
  if (secret === undefined) {
    delete process.env.JWT_SECRET;
  } else {
    process.env.JWT_SECRET = secret;
  }

  const app = Fastify({ logger: false });

  app.register(authPlugin);

  try {
    await assert.rejects(
      () => app.ready(),
      pattern
    );
  } finally {
    await app.close();
  }
}

async function createApp() {
  process.env.JWT_SECRET = validSecret;

  const app = Fastify({ logger: false });

  app.register(authPlugin);

  app.get(
    "/protected",
    { preHandler: authenticate },
    async () => ({ authenticated: true })
  );

  await app.ready();

  return app;
}

function createToken(payload, algorithm = "HS256") {
  const header = Buffer.from(
    JSON.stringify({
      alg: algorithm,
      typ: "JWT",
    })
  ).toString("base64url");

  const body = Buffer.from(
    JSON.stringify(payload)
  ).toString("base64url");

  const unsigned = `${header}.${body}`;

  const hashAlgorithm =
    algorithm === "HS512" ? "sha512" : "sha256";

  const signature = createHmac(
    hashAlgorithm,
    validSecret
  )
    .update(unsigned)
    .digest("base64url");

  return `${unsigned}.${signature}`;
}

// TEST 1
test("startup rejects a missing JWT secret", async () => {
  await assertStartupRejected(
    undefined,
    /JWT_SECRET is required/
  );
});

// TEST 2
test("startup rejects an empty JWT secret", async () => {
  await assertStartupRejected(
    "",
    /JWT_SECRET is required/
  );
});

// TEST 3
test("startup rejects a whitespace-only JWT secret", async () => {
  await assertStartupRejected(
    " ".repeat(40),
    /JWT_SECRET is required/
  );
});

// TEST 4
test("startup rejects a JWT secret shorter than 32 bytes", async () => {
  await assertStartupRejected(
    "a".repeat(31),
    /JWT_SECRET must contain at least 32 bytes/
  );
});

// TEST 5
test("startup accepts a valid JWT secret", async () => {
  const app = await createApp();

  try {
    assert.ok(app.jwt);
  } finally {
    await app.close();
  }
});

// TEST 6
test("new JWTs use HS256", async () => {
  const app = await createApp();

  try {
    const token = app.jwt.sign({
      userId: 7,
      username: "testuser",
    });

    const header = JSON.parse(
      Buffer.from(
        token.split(".")[0],
        "base64url"
      ).toString("utf8")
    );

    assert.equal(header.alg, "HS256");
  } finally {
    await app.close();
  }
});

// TEST 7
test("authentication rejects JWTs without expiration", async () => {
  const app = await createApp();

  try {
    const token = createToken({
      userId: 7,
      username: "testuser",
      iat: Math.floor(Date.now() / 1000),
    });

    const response = await app.inject({
      method: "GET",
      url: "/protected",
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    assert.equal(response.statusCode, 401, response.body);
  } finally {
    await app.close();
  }
});

// TEST 8
test("authentication rejects JWTs signed with HS512", async () => {
  const app = await createApp();

  try {
    const now = Math.floor(Date.now() / 1000);

    const token = createToken(
      {
        userId: 7,
        username: "testuser",
        iat: now,
        exp: now + 3600,
      },
      "HS512"
    );

    const response = await app.inject({
      method: "GET",
      url: "/protected",
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    assert.equal(response.statusCode, 401, response.body);
  } finally {
    await app.close();
  }
});

// TEST 9
test("authentication accepts valid HS256 JWTs with expiration", async () => {
  const app = await createApp();

  try {
    const token = app.jwt.sign({
      userId: 7,
      username: "testuser",
    });

    const response = await app.inject({
      method: "GET",
      url: "/protected",
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    assert.equal(response.statusCode, 200, response.body);
  } finally {
    await app.close();
  }
});