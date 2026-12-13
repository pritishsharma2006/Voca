import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { randomUUID } from "node:crypto";

import { pgPool } from "../src/config/postgres.ts";
import {
    getFollowers,
    getFollowing,
} from "../src/data/follow.ts";

const databaseUrl = new URL(process.env.DATABASE_URL);

if (
    !["localhost", "127.0.0.1"].includes(databaseUrl.hostname) ||
    databaseUrl.pathname !== "/voca_outbox_test"
) {
    throw new Error("Integration tests require the local test database");
}

const suffix = randomUUID().replaceAll("-", "").slice(0, 12);

const createdUserIds = [];
const relatedUsers = [];

let target;
let unrelatedUser;

async function createTestUser(name) {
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

before(async () => {
    target = await createTestUser("target");
    unrelatedUser = await createTestUser("unrelated");

    for (let i = 0; i < 55; i++) {
        relatedUsers.push(
            await createTestUser(`related${i}`)
        );
    }

    for (const user of relatedUsers) {
        await pgPool.query(
            `INSERT INTO public."follow"
                ("followerId", "followingId")
             VALUES ($1, $2), ($2, $1)`,
            [user.id, target.id]
        );
    }
});

after(async () => {
    try {
        if (createdUserIds.length > 0) {
            await pgPool.query(
                `DELETE FROM public."follow"
                 WHERE "followerId" = ANY($1::int[])
                    OR "followingId" = ANY($1::int[])`,
                [createdUserIds]
            );

            await pgPool.query(
                `DELETE FROM public."user"
                 WHERE id = ANY($1::int[])`,
                [createdUserIds]
            );
        }
    } finally {
        await pgPool.end();
    }
});

test("followers query enforces the default limit of 50", async () => {
    const result = await getFollowers(target.id);

    assert.equal(result.length, 50);
    assert.deepEqual(result, relatedUsers.slice(0, 50));
});

test("following query enforces the default limit of 50", async () => {
    const result = await getFollowing(target.id);

    assert.equal(result.length, 50);
    assert.deepEqual(result, relatedUsers.slice(0, 50));
});

test("followers query supports a custom limit", async () => {
    const result = await getFollowers(target.id, 5);

    assert.deepEqual(result, relatedUsers.slice(0, 5));
});

test("following query supports a custom limit", async () => {
    const result = await getFollowing(target.id, 10);

    assert.deepEqual(result, relatedUsers.slice(0, 10));
});

test("followers query returns empty results for an unrelated user", async () => {
    const result = await getFollowers(unrelatedUser.id);

    assert.deepEqual(result, []);
});

test("following query returns empty results for an unrelated user", async () => {
    const result = await getFollowing(unrelatedUser.id);

    assert.deepEqual(result, []);
});

test("followers query exposes only public user fields", async () => {
    const result = await getFollowers(target.id);

    for (const user of result) {
        assert.deepEqual(
            Object.keys(user).sort(),
            ["id", "username"]
        );
    }
});

test("following query exposes only public user fields", async () => {
    const result = await getFollowing(target.id);

    for (const user of result) {
        assert.deepEqual(
            Object.keys(user).sort(),
            ["id", "username"]
        );
    }
});

test("followers and following queries preserve relationship direction", async () => {
    await pgPool.query(
        `INSERT INTO public."follow"
            ("followerId", "followingId")
         VALUES ($1, $2)`,
        [unrelatedUser.id, target.id]
    );

    try {
        const followers = await getFollowers(target.id, 100);
        const following = await getFollowing(target.id, 100);

        assert.equal(followers.length, 56);
        assert.equal(following.length, 55);

        assert.ok(
            followers.some(
                (user) => user.id === unrelatedUser.id
            )
        );

        assert.ok(
            !following.some(
                (user) => user.id === unrelatedUser.id
            )
        );

        assert.deepEqual(
            await getFollowing(unrelatedUser.id),
            [target]
        );

        assert.deepEqual(
            await getFollowers(unrelatedUser.id),
            []
        );
    } finally {
        await pgPool.query(
            `DELETE FROM public."follow"
             WHERE "followerId" = $1
               AND "followingId" = $2`,
            [unrelatedUser.id, target.id]
        );
    }
});
