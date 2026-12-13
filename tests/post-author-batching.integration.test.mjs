import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";

import { pgPool } from "../src/config/postgres.ts";
import { db } from "../src/prisma/db.ts";
import { getPublicPostAuthors } from "../src/data/post.ts";
import authPlugin from "../src/plugins/auth.ts";
import { postRoutes } from "../src/routes/post.ts";

import "./helpers/jwt-secret.mjs";

// Prevent execution against the development or production database.

const databaseUrl = new URL(process.env.DATABASE_URL);

if (
  !["localhost", "127.0.0.1"].includes(databaseUrl.hostname) ||
  databaseUrl.pathname !== "/voca_outbox_test"
) {
  throw new Error(
    "Integration tests require the local test database"
  );
}

const suffix = randomUUID()
  .replaceAll("-", "")
  .slice(0, 12);

const createdUserIds = [];
const createdAudioIds = [];
const createdPostIds = [];

let firstAuthor;
let secondAuthor;
let anonymousAuthor;

let categoryId;
let tagId;

let app;
let token;

const fixtures = [];

async function createUser(name) {
  const username = `${name}_${suffix}`;

  const result = await pgPool.query(
    `INSERT INTO public."user"
        (username, email, password, "updatedAt")
     VALUES ($1, $2, $3, NOW())
     RETURNING id, username`,
    [
      username,
      `${username}@example.test`,
      "integration-test-placeholder",
    ]
  );

  const user = result.rows[0];

  createdUserIds.push(user.id);

  return user;
}

async function createAudio(userId) {
  const result = await pgPool.query(
    `INSERT INTO public.audio
        ("audioRef", "storageProvider", "storageKey",
         length, "userId")
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [
      null,
      "r2",
      `audio/${randomUUID()}`,
      30,
      userId,
    ]
  );

  const audioId = result.rows[0].id;

  createdAudioIds.push(audioId);

  return audioId;
}

async function createPost(
  userId,
  {
    isAnonymous = false,
    status = "published",
    visibility = "public",
  } = {}
) {
  const audioId = await createAudio(userId);

  const result = await pgPool.query(
    `INSERT INTO public.post
        ("userId", "audioId", status, visibility,
         "isAnonymous", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, NOW())
     RETURNING id, "userId", "audioId",
               status, visibility, "isAnonymous"`,
    [
      userId,
      audioId,
      status,
      visibility,
      isAnonymous,
    ]
  );

  const post = result.rows[0];

  createdPostIds.push(post.id);

  await pgPool.query(
    `INSERT INTO public."postCategory"
        ("postId", "categoryId")
     VALUES ($1, $2)`,
    [post.id, categoryId]
  );

  await pgPool.query(
    `INSERT INTO public."postTag"
        ("postId", "tagId")
     VALUES ($1, $2)`,
    [post.id, tagId]
  );

  return post;
}

async function fetchPosts(url, authenticated = true) {
  const headers = authenticated
    ? { authorization: `Bearer ${token}` }
    : {};

  const response = await app.inject({
    method: "GET",
    url,
    headers,
  });

  assert.equal(
    response.statusCode,
    200,
    response.body
  );

  return response.json();
}

function expectedPublicPost(post) {
  const { userId, ...publicPost } = post;

  if (post.isAnonymous) {
    return publicPost;
  }

  const author = [
    firstAuthor,
    secondAuthor,
    anonymousAuthor,
  ].find((user) => user.id === userId);

  return {
    ...publicPost,
    author: author
      ? {
          id: author.id,
          username: author.username,
        }
      : null,
  };
}

function assertPostResponse(actual, expected) {
  assert.deepEqual(
    actual,
    expectedPublicPost(expected)
  );

  assert.equal("userId" in actual, false);

  if (expected.isAnonymous) {
    assert.equal("author" in actual, false);
  }
}

before(async () => {
  firstAuthor = await createUser("batchfirst");
  secondAuthor = await createUser("batchsecond");
  anonymousAuthor = await createUser("batchanon");

  const categoryResult = await pgPool.query(
    `INSERT INTO public.category
        (name, "updatedAt")
     VALUES ($1, NOW())
     RETURNING id`,
    [`batch_category_${suffix}`]
  );

  categoryId = categoryResult.rows[0].id;

  const tagResult = await pgPool.query(
    `INSERT INTO public.tag
        (name, "updatedAt")
     VALUES ($1, NOW())
     RETURNING id`,
    [`batch_tag_${suffix}`]
  );

  tagId = tagResult.rows[0].id;

  // Two public posts by the same author.

  fixtures.push(
    await createPost(firstAuthor.id)
  );

  fixtures.push(
    await createPost(firstAuthor.id)
  );

  // Public post by another author.

  fixtures.push(
    await createPost(secondAuthor.id)
  );

  // Anonymous post.

  fixtures.push(
    await createPost(anonymousAuthor.id, {
      isAnonymous: true,
    })
  );

  // Private post.

  fixtures.push(
    await createPost(firstAuthor.id, {
      visibility: "private",
    })
  );

  // Unpublished post.

  fixtures.push(
    await createPost(secondAuthor.id, {
      status: "unpublished",
    })
  );

  // Give the fixture posts deterministic timestamps.
  // This also avoids ties when testing pagination.

  await pgPool.query(
    `UPDATE public.post
     SET "createdAt" =
       NOW() - INTERVAL '1 hour'
       + id * INTERVAL '1 millisecond'
     WHERE id = ANY($1::int[])`,
    [createdPostIds]
  );

  app = Fastify({ logger: false });

  app.register(authPlugin);
  app.register(postRoutes);

  await app.ready();

  token = app.jwt.sign({
    userId: firstAuthor.id,
    username: firstAuthor.username,
  });
});

after(async () => {
  try {
    if (app) {
      await app.close();
    }

    if (createdPostIds.length > 0) {
      await pgPool.query(
        `DELETE FROM public."postCategory"
         WHERE "postId" = ANY($1::int[])`,
        [createdPostIds]
      );

      await pgPool.query(
        `DELETE FROM public."postTag"
         WHERE "postId" = ANY($1::int[])`,
        [createdPostIds]
      );

      await pgPool.query(
        `DELETE FROM public.post
         WHERE id = ANY($1::int[])`,
        [createdPostIds]
      );
    }

    if (createdAudioIds.length > 0) {
      await pgPool.query(
        `DELETE FROM public.audio
         WHERE id = ANY($1::int[])`,
        [createdAudioIds]
      );
    }

    if (categoryId !== undefined) {
      await pgPool.query(
        `DELETE FROM public.category
         WHERE id = $1`,
        [categoryId]
      );
    }

    if (tagId !== undefined) {
      await pgPool.query(
        `DELETE FROM public.tag
         WHERE id = $1`,
        [tagId]
      );
    }

    if (createdUserIds.length > 0) {
      await pgPool.query(
        `DELETE FROM public."user"
         WHERE id = ANY($1::int[])`,
        [createdUserIds]
      );
    }
  } finally {
    await Promise.allSettled([
      db.close(),
      pgPool.end(),
    ]);
  }
});

// --------------------------------------------------
// Direct database author retrieval tests
// --------------------------------------------------

test("batch retrieval returns multiple authors from PostgreSQL", async () => {
  const authors = await getPublicPostAuthors([
    firstAuthor.id,
    secondAuthor.id,
  ]);

  assert.equal(authors.length, 2);

  assert.deepEqual(
    [...authors].sort((a, b) => a.id - b.id),
    [firstAuthor, secondAuthor]
      .sort((a, b) => a.id - b.id)
  );
});

test("batch retrieval handles duplicate author IDs", async () => {
  const authors = await getPublicPostAuthors([
    firstAuthor.id,
    firstAuthor.id,
    firstAuthor.id,
    secondAuthor.id,
  ]);

  assert.equal(authors.length, 2);

  assert.equal(
    new Set(authors.map((author) => author.id)).size,
    2
  );
});

test("batch retrieval handles an empty ID array", async () => {
  const authors = await getPublicPostAuthors([]);

  assert.deepEqual(authors, []);
});

test("batch retrieval ignores nonexistent authors", async () => {
  const authors = await getPublicPostAuthors([
    firstAuthor.id,
    -1,
  ]);

  assert.deepEqual(authors, [firstAuthor]);
});

test("batch retrieval exposes only public author fields", async () => {
  const authors = await getPublicPostAuthors([
    firstAuthor.id,
    secondAuthor.id,
  ]);

  for (const author of authors) {
    assert.deepEqual(
      Object.keys(author).sort(),
      ["id", "username"]
    );
  }
});

// --------------------------------------------------
// Category discovery tests
// --------------------------------------------------

test("authenticated category feed returns all eligible posts with correct authors", async () => {
  const result = await fetchPosts(
    `/categories/${categoryId}/posts`
  );

  assert.equal(result.posts.length, 4);
  assert.equal(result.hasMore, false);

  for (const post of result.posts) {
    const expected = fixtures.find(
      (fixture) => fixture.id === post.id
    );

    assert.ok(expected);
    assertPostResponse(post, expected);
  }

  assert.deepEqual(
    result.posts.map((post) => post.id).sort(),
    fixtures.slice(0, 4)
      .map((post) => post.id).sort()
  );
});

test("guest category feed returns only anonymous posts", async () => {
  const result = await fetchPosts(
    `/categories/${categoryId}/posts`,
    false
  );

  assert.equal(result.posts.length, 1);

  assertPostResponse(
    result.posts[0],
    fixtures[3]
  );
});

test("category feed excludes private and unpublished posts", async () => {
  const result = await fetchPosts(
    `/categories/${categoryId}/posts`
  );

  const ids = result.posts.map((post) => post.id);

  assert.equal(ids.includes(fixtures[4].id), false);
  assert.equal(ids.includes(fixtures[5].id), false);
});

test("category feed preserves ordering and pagination", async () => {
  const firstPage = await fetchPosts(
    `/categories/${categoryId}/posts?limit=2&offset=0`
  );

  const secondPage = await fetchPosts(
    `/categories/${categoryId}/posts?limit=2&offset=2`
  );

  assert.equal(firstPage.posts.length, 2);
  assert.equal(secondPage.posts.length, 2);

  assert.equal(firstPage.hasMore, true);
  assert.equal(secondPage.hasMore, false);

  const actualIds = [
    ...firstPage.posts,
    ...secondPage.posts,
  ].map((post) => post.id);

  const expectedIds = fixtures
    .slice(0, 4)
    .map((post) => post.id)
    .sort((a, b) => b - a);

  assert.deepEqual(actualIds, expectedIds);
});

// --------------------------------------------------
// Tag discovery tests
// --------------------------------------------------

test("authenticated tag feed returns all eligible posts with correct authors", async () => {
  const result = await fetchPosts(
    `/tags/${tagId}/posts`
  );

  assert.equal(result.posts.length, 4);
  assert.equal(result.hasMore, false);

  for (const post of result.posts) {
    const expected = fixtures.find(
      (fixture) => fixture.id === post.id
    );

    assert.ok(expected);
    assertPostResponse(post, expected);
  }

  assert.deepEqual(
    result.posts.map((post) => post.id).sort(),
    fixtures.slice(0, 4)
      .map((post) => post.id).sort()
  );
});

test("guest tag feed returns only anonymous posts", async () => {
  const result = await fetchPosts(
    `/tags/${tagId}/posts`,
    false
  );

  assert.equal(result.posts.length, 1);

  assertPostResponse(
    result.posts[0],
    fixtures[3]
  );
});

test("tag feed excludes private and unpublished posts", async () => {
  const result = await fetchPosts(
    `/tags/${tagId}/posts`
  );

  const ids = result.posts.map((post) => post.id);

  assert.equal(ids.includes(fixtures[4].id), false);
  assert.equal(ids.includes(fixtures[5].id), false);
});

test("tag feed preserves ordering and pagination", async () => {
  const firstPage = await fetchPosts(
    `/tags/${tagId}/posts?limit=2&offset=0`
  );

  const secondPage = await fetchPosts(
    `/tags/${tagId}/posts?limit=2&offset=2`
  );

  assert.equal(firstPage.posts.length, 2);
  assert.equal(secondPage.posts.length, 2);

  assert.equal(firstPage.hasMore, true);
  assert.equal(secondPage.hasMore, false);

  const actualIds = [
    ...firstPage.posts,
    ...secondPage.posts,
  ].map((post) => post.id);

  const expectedIds = fixtures
    .slice(0, 4)
    .map((post) => post.id)
    .sort((a, b) => b - a);

  assert.deepEqual(actualIds, expectedIds);
});

test("category and tag feeds return identical public representations", async () => {
  const categoryResult = await fetchPosts(
    `/categories/${categoryId}/posts`
  );

  const tagResult = await fetchPosts(
    `/tags/${tagId}/posts`
  );

  assert.deepEqual(categoryResult, tagResult);
});
