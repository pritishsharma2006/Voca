import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import Fastify from "fastify";

import { pgPool } from "../src/config/postgres.ts";
import { db } from "../src/prisma/db.ts";
import authPlugin from "../src/plugins/auth.ts";
import { postCategoryRoutes } from "../src/routes/postCategory.ts";
import { postTagRoutes } from "../src/routes/postTag.ts";

import "./helpers/jwt-secret.mjs";

const originalQuery = Object.getOwnPropertyDescriptor(
  pgPool,
  "query"
);

const originalOrm = Object.getOwnPropertyDescriptor(
  db,
  "orm"
);

afterEach(() => {
  if (originalQuery) {
    Object.defineProperty(pgPool, "query", originalQuery);
  } else {
    delete pgPool.query;
  }

  if (originalOrm) {
    Object.defineProperty(db, "orm", originalOrm);
  } else {
    delete db.orm;
  }
});

const resources = [
  {
    name: "category",
    route: "/post-categories",
    table: "postCategory",
    model: "PostCategory",
    idField: "categoryId",
    alias: "pc",
  },
  {
    name: "tag",
    route: "/post-tags",
    table: "postTag",
    model: "PostTag",
    idField: "tagId",
    alias: "pt",
  },
];

async function createApp() {
  const app = Fastify({ logger: false });

  app.register(authPlugin);
  app.register(postCategoryRoutes);
  app.register(postTagRoutes);

  await app.ready();

  return app;
}

function stubPublicQuery(resource, rows) {
  const calls = [];

  Object.defineProperty(pgPool, "query", {
    configurable: true,
    writable: true,

    value: async (sql, params) => {
      calls.push({ sql, params });

      assert.ok(
        sql.includes(`public."${resource.table}"`)
      );

      assert.match(
        sql,
        /INNER\s+JOIN\s+public\.post\s+AS\s+p/i
      );

      assert.ok(
        sql.includes(
          `p.id = ${resource.alias}."postId"`
        )
      );

      assert.match(
        sql,
        /p\.status\s*=\s*'published'/
      );

      assert.match(
        sql,
        /p\.visibility\s*=\s*'public'/
      );

      assert.ok(
        sql.includes(
          `${resource.alias}."postId" = $1`
        )
      );

      assert.ok(
        sql.includes(
          `${resource.alias}."${resource.idField}" = $2`
        )
      );

      assert.deepEqual(params, [10, 20]);

      return {
        rows,
        rowCount: rows.length,
      };
    },
  });

  return calls;
}

function stubOwnershipAndRelationship(
  resource,
  {
    ownerId = 7,
    relationshipExists = true,
  } = {}
) {
  const calls = {
    ownership: 0,
    relationship: 0,
    deletion: 0,
    publicQuery: 0,
  };

  Object.defineProperty(pgPool, "query", {
    configurable: true,
    writable: true,

    value: async () => {
      calls.publicQuery++;

      assert.fail(
        "Owner deletion must not use public visibility lookup"
      );
    },
  });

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
            calls.ownership++;

            return {
              id: 10,
              userId: ownerId,
              status: "unpublished",
              visibility: "private",
            };
          },
        },

        [resource.model]: {
          select(...fields) {
            assert.deepEqual(fields, [
              "postId",
              resource.idField,
            ]);

            return this;
          },

          where(filter) {
            assert.deepEqual(filter, {
              postId: 10,
              [resource.idField]: 20,
            });

            return this;
          },

          async first() {
            calls.relationship++;

            return relationshipExists
              ? {
                  postId: 10,
                  [resource.idField]: 20,
                }
              : null;
          },

          async delete() {
            calls.deletion++;

            return {
              count: 1,
            };
          },
        },
      },
    },
  });

  return calls;
}

for (const resource of resources) {
  test(
    `public ${resource.name} relationship uses a single visibility-filtered query`,
    async () => {
      const relation = {
        postId: 10,
        [resource.idField]: 20,
      };

      const calls = stubPublicQuery(
        resource,
        [relation]
      );

      const app = await createApp();

      try {
        const response = await app.inject({
          method: "GET",
          url: `${resource.route}/10/20`,
        });

        assert.equal(
          response.statusCode,
          200,
          response.body
        );

        assert.deepEqual(
          response.json(),
          relation
        );

        assert.equal(calls.length, 1);
      } finally {
        await app.close();
      }
    }
  );

  test(
    `unavailable ${resource.name} relationship returns 404`,
    async () => {
      const calls = stubPublicQuery(resource, []);

      const app = await createApp();

      try {
        const response = await app.inject({
          method: "GET",
          url: `${resource.route}/10/20`,
        });

        assert.equal(response.statusCode, 404);

        assert.deepEqual(response.json(), {
          error:
            `Post-${resource.name} relationship not found`,
        });

        assert.equal(calls.length, 1);
      } finally {
        await app.close();
      }
    }
  );

  test(
    `${resource.name} relationship rejects invalid post IDs without querying PostgreSQL`,
    async () => {
      const calls = stubPublicQuery(resource, []);

      const app = await createApp();

      try {
        for (const invalidId of [
          "invalid",
          "0",
          "-1",
          "1.5",
          "9007199254740992",
        ]) {
          const response = await app.inject({
            method: "GET",
            url: `${resource.route}/${invalidId}/20`,
          });

          assert.equal(response.statusCode, 400);
        }

        assert.equal(calls.length, 0);
      } finally {
        await app.close();
      }
    }
  );

  test(
    `${resource.name} relationship rejects invalid resource IDs without querying PostgreSQL`,
    async () => {
      const calls = stubPublicQuery(resource, []);

      const app = await createApp();

      try {
        for (const invalidId of [
          "invalid",
          "0",
          "-1",
          "1.5",
          "9007199254740992",
        ]) {
          const response = await app.inject({
            method: "GET",
            url: `${resource.route}/10/${invalidId}`,
          });

          assert.equal(response.statusCode, 400);
        }

        assert.equal(calls.length, 0);
      } finally {
        await app.close();
      }
    }
  );

  test(
    `owner can delete restricted ${resource.name} relationship`,
    async () => {
      const calls = stubOwnershipAndRelationship(
        resource
      );

      const app = await createApp();

      const token = app.jwt.sign({
        userId: 7,
        username: "test-owner",
      });

      try {
        const response = await app.inject({
          method: "DELETE",
          url: `${resource.route}/10/20`,
          headers: {
            authorization: `Bearer ${token}`,
          },
        });

        assert.equal(
          response.statusCode,
          204,
          response.body
        );

        assert.equal(calls.ownership, 1);
        assert.equal(calls.relationship, 1);
        assert.equal(calls.deletion, 1);
        assert.equal(calls.publicQuery, 0);
      } finally {
        await app.close();
      }
    }
  );

  test(
    `non-owner cannot delete ${resource.name} relationship`,
    async () => {
      const calls = stubOwnershipAndRelationship(
        resource,
        { ownerId: 99 }
      );

      const app = await createApp();

      const token = app.jwt.sign({
        userId: 7,
        username: "test-user",
      });

      try {
        const response = await app.inject({
          method: "DELETE",
          url: `${resource.route}/10/20`,
          headers: {
            authorization: `Bearer ${token}`,
          },
        });

        assert.equal(response.statusCode, 403);

        assert.equal(calls.ownership, 1);
        assert.equal(calls.relationship, 0);
        assert.equal(calls.deletion, 0);
        assert.equal(calls.publicQuery, 0);
      } finally {
        await app.close();
      }
    }
  );

  test(
    `owner receives 404 when ${resource.name} relationship does not exist`,
    async () => {
      const calls = stubOwnershipAndRelationship(
        resource,
        { relationshipExists: false }
      );

      const app = await createApp();

      const token = app.jwt.sign({
        userId: 7,
        username: "test-owner",
      });

      try {
        const response = await app.inject({
          method: "DELETE",
          url: `${resource.route}/10/20`,
          headers: {
            authorization: `Bearer ${token}`,
          },
        });

        assert.equal(response.statusCode, 404);

        assert.equal(calls.ownership, 1);
        assert.equal(calls.relationship, 1);
        assert.equal(calls.deletion, 0);
        assert.equal(calls.publicQuery, 0);
      } finally {
        await app.close();
      }
    }
  );

  test(
    `unauthenticated ${resource.name} relationship deletion is rejected`,
    async () => {
      const calls = stubOwnershipAndRelationship(
        resource
      );

      const app = await createApp();

      try {
        const response = await app.inject({
          method: "DELETE",
          url: `${resource.route}/10/20`,
        });

        assert.equal(response.statusCode, 401);

        assert.equal(calls.ownership, 0);
        assert.equal(calls.relationship, 0);
        assert.equal(calls.deletion, 0);
        assert.equal(calls.publicQuery, 0);
      } finally {
        await app.close();
      }
    }
  );
}