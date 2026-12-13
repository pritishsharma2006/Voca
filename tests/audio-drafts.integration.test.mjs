import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { randomUUID } from "node:crypto";

import { pgPool } from "../src/config/postgres.ts";
import { getDraftAudios } from "../src/data/audio.ts";

const databaseUrl = new URL(process.env.DATABASE_URL);

if (
  !["localhost", "127.0.0.1"].includes(databaseUrl.hostname) ||
  databaseUrl.pathname !== "/voca_outbox_test"
) {
  throw new Error("Integration tests require the local test database");
}

const suffix = randomUUID().replaceAll("-", "").slice(0, 12);

const createdUserIds = [];
const createdAudioIds = [];
const createdPostIds = [];

let owner;
let otherUser;
let emptyUser;

let draft;
let otherDraft;

const attachedAudios = [];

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
  const key = `audio/${randomUUID()}`;

  const result = await pgPool.query(
    `INSERT INTO public.audio
        ("audioRef", "storageProvider", "storageKey",
         length, "userId")
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, "audioRef", length`,
    [
      null,
      "r2",
      key,
      30,
      userId,
    ]
  );

  const audio = result.rows[0];

  createdAudioIds.push(audio.id);

  return audio;
}

async function createPost(
  userId,
  audioId,
  status,
  visibility,
  isAnonymous = false
) {
  const result = await pgPool.query(
    `INSERT INTO public.post
        ("userId", "audioId", status, visibility,
         "isAnonymous", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, NOW())
     RETURNING id`,
    [userId, audioId, status, visibility, isAnonymous]
  );

  const postId = result.rows[0].id;

  createdPostIds.push(postId);

  return postId;
}

before(async () => {
  owner = await createUser("draftowner");
  otherUser = await createUser("otherowner");
  emptyUser = await createUser("emptyowner");

  draft = await createAudio(owner.id);
  otherDraft = await createAudio(otherUser.id);

  const combinations = [
    ["published", "public", false],
    ["published", "private", false],
    ["unpublished", "public", false],
    ["unpublished", "private", false],
    ["published", "public", true],
  ];

  for (const [status, visibility, isAnonymous] of combinations) {
    const audio = await createAudio(owner.id);

    await createPost(
      owner.id,
      audio.id,
      status,
      visibility,
      isAnonymous
    );

    attachedAudios.push({
      audio,
      status,
      visibility,
      isAnonymous,
    });
  }
});

after(async () => {
  try {
    if (createdPostIds.length > 0) {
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

    if (createdUserIds.length > 0) {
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

test("returns only unattached audio owned by the user", async () => {
  const result = await getDraftAudios(owner.id);

  assert.deepEqual(result, [draft]);
});

test("excludes audio belonging to another user", async () => {
  const result = await getDraftAudios(owner.id);

  assert.ok(
    !result.some((audio) => audio.id === otherDraft.id)
  );

  assert.deepEqual(
    await getDraftAudios(otherUser.id),
    [otherDraft]
  );
});

test("returns an empty array for a user without audio", async () => {
  assert.deepEqual(
    await getDraftAudios(emptyUser.id),
    []
  );
});

test("excludes audio attached to published public posts", async () => {
  const result = await getDraftAudios(owner.id);

  assert.ok(
    !result.some(
      (audio) => audio.id === attachedAudios[0].audio.id
    )
  );
});

test("excludes audio attached to published private posts", async () => {
  const result = await getDraftAudios(owner.id);

  assert.ok(
    !result.some(
      (audio) => audio.id === attachedAudios[1].audio.id
    )
  );
});

test("excludes audio attached to unpublished public posts", async () => {
  const result = await getDraftAudios(owner.id);

  assert.ok(
    !result.some(
      (audio) => audio.id === attachedAudios[2].audio.id
    )
  );
});

test("excludes audio attached to unpublished private posts", async () => {
  const result = await getDraftAudios(owner.id);

  assert.ok(
    !result.some(
      (audio) => audio.id === attachedAudios[3].audio.id
    )
  );
});

test("excludes audio attached to anonymous posts", async () => {
  const result = await getDraftAudios(owner.id);

  assert.ok(
    !result.some(
      (audio) => audio.id === attachedAudios[4].audio.id
    )
  );
});

test("returns only required audio fields", async () => {
  const result = await getDraftAudios(owner.id);

  assert.equal(result.length, 1);

  assert.deepEqual(
    Object.keys(result[0]).sort(),
    ["audioRef", "id", "length"]
  );
});

test("preserves nullable audio references", async () => {
  const result = await getDraftAudios(owner.id);

  assert.equal(result.length, 1);
  assert.equal(result[0].audioRef, null);
});

test("audio disappears from drafts immediately after post creation", async () => {
  const audio = await createAudio(owner.id);

  const beforePublishing = await getDraftAudios(owner.id);

  assert.ok(
    beforePublishing.some((item) => item.id === audio.id)
  );

  await createPost(
    owner.id,
    audio.id,
    "published",
    "public"
  );

  const afterPublishing = await getDraftAudios(owner.id);

  assert.ok(
    !afterPublishing.some((item) => item.id === audio.id)
  );
});
