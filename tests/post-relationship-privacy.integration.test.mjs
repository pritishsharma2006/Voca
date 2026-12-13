import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";

import { pgPool } from "../src/config/postgres.ts";
import { db } from "../src/prisma/db.ts";
import authPlugin from "../src/plugins/auth.ts";
import { postCategoryRoutes } from "../src/routes/postCategory.ts";
import { postTagRoutes } from "../src/routes/postTag.ts";

import "./helpers/jwt-secret.mjs";

// Prevent execution against development or production.

const databaseUrl = new URL(process.env.DATABASE_URL);

if (
  !["localhost", "127.0.0.1"].includes(
    databaseUrl.hostname
  ) ||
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

let owner;
let otherUser;

let categoryId;
let tagId;

let app;
let ownerToken;
let otherToken;

const fixtures = {};

const resources = [
  {
    name: "category",
    route: "/post-categories",
    idField: "categoryId",
    getId: () => categoryId,
  },
  {
    name: "tag",
    route: "/post-tags",
    idField: "tagId",
    getId: () => tagId,
  },
];

async function createUser(name) {
  const username = `${name}_${suffix}`;

  const result = await pgPool.query(
    `
      INSERT INTO public."user"
        (username, email, password, "updatedAt")
      VALUES ($1, $2, $3, NOW())
      RETURNING id, username
    `,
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
    `
      INSERT INTO public.audio
        ("audioRef", "storageProvider", "storageKey",
         length, "userId")
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id
    `,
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

async function createPost({
  status = "published",
  visibility = "public",
  isAnonymous = false,
  attachRelationships = true,
} = {}) {
  const audioId = await createAudio(owner.id);

  const result = await pgPool.query(
    `
      INSERT INTO public.post
        ("userId", "audioId", status, visibility,
         "isAnonymous", "updatedAt")
      VALUES ($1, $2, $3, $4, $5, NOW())
      RETURNING id
    `,
    [
      owner.id,
      audioId,
      status,
      visibility,
      isAnonymous,
    ]
  );

  const postId = result.rows[0].id;

  createdPostIds.push(postId);

  if (attachRelationships) {
    await pgPool.query(
      `
        INSERT INTO public."postCategory"
          ("postId", "categoryId")
        VALUES ($1, $2)
      `,
      [postId, categoryId]
    );

    await pgPool.query(
      `
        INSERT INTO public."postTag"
          ("postId", "tagId")
        VALUES ($1, $2)
      `,
      [postId, tagId]
    );
  }

  return postId;
}

async function getRelationship(
  resource,
  postId,
  token
) {
  return await app.inject({
    method: "GET",
    url: `${resource.route}/${postId}/${resource.getId()}`,
    headers: token
      ? { authorization: `Bearer ${token}` }
      : {},
  });
}

async function deleteRelationship(
  resource,
  postId,
  token
) {
  return await app.inject({
    method: "DELETE",
    url: `${resource.route}/${postId}/${resource.getId()}`,
    headers: {
      authorization: `Bearer ${token}`,
    },
  });
}

function assertPublicRelationship(
  response,
  resource,
  postId
) {
  assert.equal(
    response.statusCode,
    200,
    response.body
  );

  assert.deepEqual(response.json(), {
    postId,
    [resource.idField]: resource.getId(),
  });
}

function assertHiddenRelationship(
  response,
  resource
) {
  assert.equal(
    response.statusCode,
    404,
    response.body
  );

  assert.deepEqual(response.json(), {
    error:
      `Post-${resource.name} relationship not found`,
  });
}

before(async () => {
  owner = await createUser("relowner");
  otherUser = await createUser("relother");

  const categoryResult = await pgPool.query(
    `
      INSERT INTO public.category
        (name, "updatedAt")
      VALUES ($1, NOW())
      RETURNING id
    `,
    [`privacy_category_${suffix}`]
  );

  categoryId = categoryResult.rows[0].id;

  const tagResult = await pgPool.query(
    `
      INSERT INTO public.tag
        (name, "updatedAt")
      VALUES ($1, NOW())
      RETURNING id
    `,
    [`privacy_tag_${suffix}`]
  );

  tagId = tagResult.rows[0].id;

  fixtures.publicNamed = await createPost();

  fixtures.publicAnonymous = await createPost({
    isAnonymous: true,
  });

  fixtures.privatePublished = await createPost({
    visibility: "private",
  });

  fixtures.publicUnpublished = await createPost({
    status: "unpublished",
  });

  fixtures.privateUnpublished = await createPost({
    status: "unpublished",
    visibility: "private",
  });

  fixtures.privateAnonymous = await createPost({
    visibility: "private",
    isAnonymous: true,
  });

  fixtures.unpublishedAnonymous = await createPost({
    status: "unpublished",
    isAnonymous: true,
  });

  fixtures.missingRelationship = await createPost({
    attachRelationships: false,
  });

  app = Fastify({ logger: false });

  app.register(authPlugin);
  app.register(postCategoryRoutes);
  app.register(postTagRoutes);

  await app.ready();

  ownerToken = app.jwt.sign({
    userId: owner.id,
    username: owner.username,
  });

  otherToken = app.jwt.sign({
    userId: otherUser.id,
    username: otherUser.username,
  });
});

after(async () => {
  try {
    if (app) {
      await app.close();
    }

    if (createdPostIds.length > 0) {
      await pgPool.query(
        `
          DELETE FROM public."postCategory"
          WHERE "postId" = ANY($1::int[])
        `,
        [createdPostIds]
      );

      await pgPool.query(
        `
          DELETE FROM public."postTag"
          WHERE "postId" = ANY($1::int[])
        `,
        [createdPostIds]
      );

      await pgPool.query(
        `
          DELETE FROM public.post
          WHERE id = ANY($1::int[])
        `,
        [createdPostIds]
      );
    }

    if (createdAudioIds.length > 0) {
      await pgPool.query(
        `
          DELETE FROM public.audio
          WHERE id = ANY($1::int[])
        `,
        [createdAudioIds]
      );
    }

    if (categoryId !== undefined) {
      await pgPool.query(
        `
          DELETE FROM public.category
          WHERE id = $1
        `,
        [categoryId]
      );
    }

    if (tagId !== undefined) {
      await pgPool.query(
        `
          DELETE FROM public.tag
          WHERE id = $1
        `,
        [tagId]
      );
    }

    if (createdUserIds.length > 0) {
      await pgPool.query(
        `
          DELETE FROM public."user"
          WHERE id = ANY($1::int[])
        `,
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

for (const resource of resources) {
  test(
    `guest can retrieve public named ${resource.name} relationship`,
    async () => {
      const postId = fixtures.publicNamed;

      const response = await getRelationship(
        resource,
        postId
      );

      assertPublicRelationship(
        response,
        resource,
        postId
      );
    }
  );

  test(
    `guest can retrieve public anonymous ${resource.name} relationship`,
    async () => {
      const postId = fixtures.publicAnonymous;

      const response = await getRelationship(
        resource,
        postId
      );

      assertPublicRelationship(
        response,
        resource,
        postId
      );
    }
  );

  const restrictedFixtures = [
    ["published private", "privatePublished"],
    ["unpublished public", "publicUnpublished"],
    ["unpublished private", "privateUnpublished"],
    ["private anonymous", "privateAnonymous"],
    ["unpublished anonymous", "unpublishedAnonymous"],
  ];

  for (const [description, fixture] of restrictedFixtures) {
    test(
      `${description} ${resource.name} relationship is hidden`,
      async () => {
        const response = await getRelationship(
          resource,
          fixtures[fixture]
        );

        assertHiddenRelationship(
          response,
          resource
        );
      }
    );
  }

  test(
    `missing ${resource.name} relationship returns 404`,
    async () => {
      const response = await getRelationship(
        resource,
        fixtures.missingRelationship
      );

      assertHiddenRelationship(
        response,
        resource
      );
    }
  );

  test(
    `authenticated non-owner cannot read private ${resource.name} relationship`,
    async () => {
      const response = await getRelationship(
        resource,
        fixtures.privatePublished,
        otherToken
      );

      assertHiddenRelationship(
        response,
        resource
      );
    }
  );

  test(
    `public ${resource.name} lookup does not bypass visibility for owner`,
    async () => {
      const response = await getRelationship(
        resource,
        fixtures.privatePublished,
        ownerToken
      );

      assertHiddenRelationship(
        response,
        resource
      );
    }
  );

  test(
    `${resource.name} relationship becomes hidden after unpublishing`,
    async () => {
      const postId = await createPost();

      const beforeResponse = await getRelationship(
        resource,
        postId
      );

      assertPublicRelationship(
        beforeResponse,
        resource,
        postId
      );

      await pgPool.query(
        `
          UPDATE public.post
          SET status = 'unpublished',
              "updatedAt" = NOW()
          WHERE id = $1
        `,
        [postId]
      );

      const afterResponse = await getRelationship(
        resource,
        postId
      );

      assertHiddenRelationship(
        afterResponse,
        resource
      );
    }
  );

  test(
    `${resource.name} relationship becomes hidden after changing visibility`,
    async () => {
      const postId = await createPost();

      const beforeResponse = await getRelationship(
        resource,
        postId
      );

      assertPublicRelationship(
        beforeResponse,
        resource,
        postId
      );

      await pgPool.query(
        `
          UPDATE public.post
          SET visibility = 'private',
              "updatedAt" = NOW()
          WHERE id = $1
        `,
        [postId]
      );

      const afterResponse = await getRelationship(
        resource,
        postId
      );

      assertHiddenRelationship(
        afterResponse,
        resource
      );
    }
  );

  test(
    `owner can remove private ${resource.name} relationship`,
    async () => {
      const postId = await createPost({
        visibility: "private",
      });

      const response = await deleteRelationship(
        resource,
        postId,
        ownerToken
      );

      assert.equal(
        response.statusCode,
        204,
        response.body
      );

      const secondResponse = await deleteRelationship(
        resource,
        postId,
        ownerToken
      );

      assert.equal(
        secondResponse.statusCode,
        404
      );
    }
  );

  test(
    `owner can remove unpublished ${resource.name} relationship`,
    async () => {
      const postId = await createPost({
        status: "unpublished",
      });

      const response = await deleteRelationship(
        resource,
        postId,
        ownerToken
      );

      assert.equal(
        response.statusCode,
        204,
        response.body
      );

      const secondResponse = await deleteRelationship(
        resource,
        postId,
        ownerToken
      );

      assert.equal(
        secondResponse.statusCode,
        404
      );
    }
  );

  test(
    `non-owner cannot remove ${resource.name} relationship`,
    async () => {
      const postId = await createPost();

      const response = await deleteRelationship(
        resource,
        postId,
        otherToken
      );

      assert.equal(response.statusCode, 403);

      const getResponse = await getRelationship(
        resource,
        postId
      );

      assertPublicRelationship(
        getResponse,
        resource,
        postId
      );
    }
  );

  test(
    `owner can remove public ${resource.name} relationship`,
    async () => {
      const postId = await createPost();

      const response = await deleteRelationship(
        resource,
        postId,
        ownerToken
      );

      assert.equal(
        response.statusCode,
        204,
        response.body
      );

      const getResponse = await getRelationship(
        resource,
        postId
      );

      assertHiddenRelationship(
        getResponse,
        resource
      );
    }
  );
}