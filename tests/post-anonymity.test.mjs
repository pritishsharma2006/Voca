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

async function createApp() {
  const app = Fastify({ logger: false });
  app.register(authPlugin);
  app.register(postRoutes);
  await app.ready();
  return app;
}

function stubIdentityLookup(user) {
  Object.defineProperty(db, "orm", {
    configurable: true,
    writable: true,
    value: {
      public: {
        User: {
          select() {
            return this;
          },
          where() {
            return this;
          },
          async first() {
            return user;
          },
        },
        Post: {
          select() {
            return this;
          },
          where() {
            return this;
          },
          async first() {
            return { id: 1, userId: 42 };
          },
        },
      },
    },
  });
}

function stubPostCreation({ audioOwnerId = 7 } = {}) {
  const created = [];

  Object.defineProperty(db, "orm", {
    configurable: true,
    writable: true,
    value: {
      public: {
        Audio: {
          select() {
            return this;
          },
          where() {
            return this;
          },
          async first() {
            return { id: 5, userId: audioOwnerId };
          },
        },
        User: {
          select() {
            return this;
          },
          where() {
            return this;
          },
          async first() {
            return { id: 7, username: "test-user" };
          },
        },
        Post: {
          select() {
           return this;
          },
          where() {
           return this;
          },
          async first() {
            return null;
          },
          async create(data) {
            created.push(data);
           return {
             id: 1,
             ...data,
              likeCount: 0,
            };
          },
        },
      },
    },
  });

  return created;
}

function stubPublicPostReads(post) {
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
          limit() {
            return this;
          },
          offset() {
            return this;
          },
          orderBy() {
            return this;
          },
          async first() {
            return post;
          },
          async all() {
            return post ? [post] : [];
          },
        },
      },
    },
  });
}

function stubPostUpdate({ ownerId = 7, postUserId = 7 } = {}) {
  let updatedStatus = null;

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
            return {
              id: 1,
              userId: postUserId,
              audioId: 5,
              status: updatedStatus ?? "published",
              visibility: "public",
              isAnonymous: true,
            };
          },
          async update(data) {
            updatedStatus = data.status;
          },
        },
        User: {
          select() {
            return this;
          },
          where() {
            return this;
          },
          async first() {
            return { id: 7, username: "test-user" };
          },
        },
      },
    },
  });
}

async function createAuthenticatedApp(userId = 7) {
  const app = await createApp();
  const token = app.jwt.sign({
    userId,
    username: "test-user",
  });

  return { app, token };
}

// Moderator identity tests

test("identity endpoint requires authentication", async () => {
  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/posts/1/identity",
    });

    assert.equal(response.statusCode, 401);
  } finally {
    await app.close();
  }
});

test("identity endpoint rejects ordinary users", async () => {
  stubIdentityLookup({ id: 7, role: "USER" });
  const { app, token } = await createAuthenticatedApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/posts/1/identity",
      headers: { authorization: `Bearer ${token}` },
    });

    assert.equal(response.statusCode, 403);
  } finally {
    await app.close();
  }
});

test("moderators can retrieve a post's creator identity", async () => {
  stubIdentityLookup({ id: 7, role: "MODERATOR" });
  const { app, token } = await createAuthenticatedApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/posts/1/identity",
      headers: { authorization: `Bearer ${token}` },
    });

    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), {
      postId: 1,
      userId: 42,
    });
  } finally {
    await app.close();
  }
});

test("identity endpoint rejects invalid post IDs", async () => {
  stubIdentityLookup({ id: 7, role: "MODERATOR" });
  const { app, token } = await createAuthenticatedApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/posts/not-an-id/identity",
      headers: { authorization: `Bearer ${token}` },
    });

    assert.equal(response.statusCode, 400);
  } finally {
    await app.close();
  }
});

// Anonymous post creation tests

test("creating an anonymous post persists isAnonymous=true without exposing userId or author", async () => {
  const created = stubPostCreation();
  const { app, token } = await createAuthenticatedApp();

  try {
    const response = await app.inject({
      method: "POST",
      url: "/posts",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        audioId: 5,
        status: "published",
        visibility: "public",
        isAnonymous: true,
      },
    });

    assert.equal(response.statusCode, 201, response.body);
    assert.equal(created.length, 1);
    assert.equal(created[0].isAnonymous, true);
    assert.equal(created[0].userId, 7);

    const body = response.json();
    assert.equal(body.isAnonymous, true);
    assert.equal("userId" in body, false);
    assert.equal("author" in body, false);
  } finally {
    await app.close();
  }
});

test("omitting isAnonymous defaults to false and exposes only public author fields", async () => {
  const created = stubPostCreation();
  const { app, token } = await createAuthenticatedApp();

  try {
    const response = await app.inject({
      method: "POST",
      url: "/posts",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        audioId: 5,
        status: "published",
        visibility: "public",
      },
    });

    assert.equal(response.statusCode, 201, response.body);
    assert.equal(created.length, 1);
    assert.equal(created[0].isAnonymous, false);

    const body = response.json();
    assert.equal(body.isAnonymous, false);
    assert.equal("userId" in body, false);
    assert.deepEqual(body.author, {
      id: 7,
      username: "test-user",
    });
    assert.equal("email" in body.author, false);
    assert.equal("password" in body.author, false);
  } finally {
    await app.close();
  }
});

test("rejects a non-boolean isAnonymous value", async () => {
  const created = stubPostCreation();
  const { app, token } = await createAuthenticatedApp();

  try {
    const response = await app.inject({
      method: "POST",
      url: "/posts",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        audioId: 5,
        status: "published",
        visibility: "public",
        isAnonymous: "true",
      },
    });

    assert.equal(response.statusCode, 400);
    assert.equal(created.length, 0);
  } finally {
    await app.close();
  }
});

// Public post response privacy tests

test("public post detail hides the creator of anonymous posts", async () => {
  stubPublicPostReads({
    id: 1,
    userId: 42,
    audioId: 5,
    status: "published",
    visibility: "public",
    isAnonymous: true,
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/posts/1",
    });

    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();

    assert.equal(body.isAnonymous, true);
    assert.equal("userId" in body, false);
    assert.equal("author" in body, false);
  } finally {
    await app.close();
  }
});

test("public post list hides the creator of anonymous posts", async () => {
  stubPublicPostReads({
    id: 1,
    userId: 42,
    audioId: 5,
    status: "published",
    visibility: "public",
    isAnonymous: true,
  });

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/posts",
    });

    assert.equal(response.statusCode, 200, response.body);
    const body = response.json().posts[0];

    assert.equal(body.isAnonymous, true);
    assert.equal("userId" in body, false);
    assert.equal("author" in body, false);
  } finally {
    await app.close();
  }
});

test("public post detail does not expose private posts", async () => {
  stubPublicPostReads(null);

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/posts/1",
    });

    assert.equal(response.statusCode, 404);
  } finally {
    await app.close();
  }
});

test("public post detail does not expose unpublished posts", async () => {
  stubPublicPostReads(null);

  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/posts/1",
    });

    assert.equal(response.statusCode, 404);
  } finally {
    await app.close();
  }
});

test("owner can update an anonymous post without exposing creator identity", async () => {
  stubPostUpdate();
  const { app, token } = await createAuthenticatedApp();

  try {
    const response = await app.inject({
      method: "PATCH",
      url: "/posts/1",
      headers: { authorization: `Bearer ${token}` },
      payload: { status: "unpublished" },
    });

    assert.equal(response.statusCode, 200, response.body);

    const body = response.json();
    assert.equal(body.status, "unpublished");
    assert.equal(body.isAnonymous, true);
    assert.equal("userId" in body, false);
    assert.equal("author" in body, false);
  } finally {
    await app.close();
  }
});

function stubFeedPosts() {
  const posts = [
    {
      id: 1,
      userId: 42,
      audioId: 5,
      status: "published",
      visibility: "public",
      isAnonymous: true,
    },
    {
      id: 2,
      userId: 7,
      audioId: 6,
      status: "published",
      visibility: "public",
      isAnonymous: false,
    },
  ];

  let filters = {};

  const authorQueries = [];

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

          limit() {
            return this;
          },

          offset() {
            return this;
          },

          orderBy() {
            return this;
          },

          async all() {
            return posts.filter((post) =>
              Object.entries(filters).every(
                ([key, value]) => post[key] === value
              )
            );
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
                  assert.deepEqual(ids, [7]);
                  authorQueries.push([...ids]);
                  return true;
                },
              },
            });

            return this;
          },

          async all() {
            return [
              {
                id: 7,
                username: "test-user",
              },
            ];
          },

          async first() {
            assert.fail(
              "Feed must use batch author retrieval"
            );
          },
        },
      },
    },
  });

  return { authorQueries };
}

test("guest feed returns anonymous posts only", async () => {
  stubFeedPosts();
  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/posts",
    });

    assert.equal(response.statusCode, 200);
    const body = response.json();

    assert.equal(body.posts.length, 1);
    assert.equal(body.posts[0].id, 1);
    assert.equal(body.posts[0].isAnonymous, true);
    assert.equal("userId" in body.posts[0], false);
    assert.equal("author" in body.posts[0], false);
  } finally {
    await app.close();
  }
});

test("authenticated feed returns anonymous and non-anonymous posts", async () => {
  stubFeedPosts();
  const { app, token } = await createAuthenticatedApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/posts",
      headers: { authorization: `Bearer ${token}` },
    });

    assert.equal(response.statusCode, 200);
    const body = response.json();

    assert.equal(body.posts.length, 2);
    assert.equal(body.posts[0].isAnonymous, true);
    assert.equal("userId" in body.posts[0], false);
    assert.equal("author" in body.posts[0], false);

    assert.equal(body.posts[1].isAnonymous, false);
    assert.deepEqual(body.posts[1].author, {
      id: 7,
      username: "test-user",
    });
  } finally {
    await app.close();
  }
});

test("feed rejects an invalid authentication token", async () => {
  const app = await createApp();

  try {
    const response = await app.inject({
      method: "GET",
      url: "/posts",
      headers: { authorization: "Bearer invalid-token" },
    });

    assert.equal(response.statusCode, 401);
  } finally {
    await app.close();
  }
});