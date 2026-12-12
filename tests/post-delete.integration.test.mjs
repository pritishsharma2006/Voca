
import pg from "pg";
import { deletePost } from "../src/data/post.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/prisma/db.ts";

test("PostgreSQL rolls back a deletion when the transaction fails", async () => {
  const databaseUrl = process.env.DATABASE_URL;

assert.ok(databaseUrl, "DATABASE_URL must be set");

const parsedUrl = new URL(databaseUrl);

assert.ok(
    ["localhost", "127.0.0.1"].includes(parsedUrl.hostname),
    "Refusing to run against a non-local database",
);

assert.equal(
    parsedUrl.pathname,
    "/voca_outbox_test",
    "Refusing to run against anything except voca_outbox_test",
);

  const user = await db.orm.public.User.create({
    username: "rollback_test_user",
    email: "rollback_test_user@voca.test",
    password: "integration-test-only",
    updatedAt: new Date().toISOString(),
  });

  let audio;

  try {
    audio = await db.orm.public.Audio.create({
      audioRef: "https://example.com/rollback-test.mp3",
      cloudinaryPublicId: "rollback_test_audio",
      length: 30,
      userId: user.id,
    });

    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.orm.public.Audio
          .where({ id: audio.id })
          .delete();

        throw new Error("Force transaction rollback");
      }),
      /Force transaction rollback/,
    );

    const preservedAudio = await db.orm.public.Audio
      .select("id")
      .where({ id: audio.id })
      .first();

    assert.ok(
      preservedAudio,
      "Audio should still exist after the transaction rolls back",
    );
  } finally {
    if (audio) {
      await db.orm.public.Audio.where({ id: audio.id }).delete();
    }

    await db.orm.public.User.where({ id: user.id }).delete();
  }
});

test("deletePost rolls back when dependent-record deletion fails", async () => {
  const databaseUrl = process.env.DATABASE_URL;

assert.ok(databaseUrl, "DATABASE_URL must be set");

const parsedUrl = new URL(databaseUrl);

assert.ok(
    ["localhost", "127.0.0.1"].includes(parsedUrl.hostname),
    "Refusing to run against a non-local database",
);

assert.equal(
    parsedUrl.pathname,
    "/voca_outbox_test",
    "Refusing to run against anything except voca_outbox_test",
);

  const user = await db.orm.public.User.create({
    username: `delete_rollback_${Date.now()}`,
    email: `delete_rollback_${Date.now()}@voca.test`,
    password: "integration-test-only",
    updatedAt: new Date().toISOString(),
  });

  let audio;
  let post;
  let comment;

  const pool = new pg.Pool({
    connectionString: databaseUrl,
  });

  const triggerName = `voca_fail_comment_delete_${user.id}`;
  const functionName = `voca_fail_comment_delete_fn_${user.id}`;

  try {
    audio = await db.orm.public.Audio.create({
      audioRef: "https://example.com/delete-rollback.mp3",
      cloudinaryPublicId: `delete_rollback_${user.id}`,
      length: 30,
      userId: user.id,
    });

    post = await db.orm.public.Post.create({
      userId: user.id,
      audioId: audio.id,
      status: "published",
      visibility: "public",
      updatedAt: new Date().toISOString(),
    });

    comment = await db.orm.public.Comment.create({
      content: "Rollback test comment",
      userId: user.id,
      postId: post.id,
      updatedAt: new Date().toISOString(),
    });

    await pool.query(`
      CREATE FUNCTION public.${functionName}()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        RAISE EXCEPTION 'Forced integration-test comment deletion failure';
      END;
      $$;
    `);

    await pool.query(`
      CREATE TRIGGER ${triggerName}
      BEFORE DELETE ON public.comment
      FOR EACH ROW
      EXECUTE FUNCTION public.${functionName}();
    `);

    await assert.rejects(
      deletePost(post.id, user.id),
      /Forced integration-test comment deletion failure/,
    );

    const preservedPost = await db.orm.public.Post
      .select("id")
      .where({ id: post.id })
      .first();

    const preservedComment = await db.orm.public.Comment
      .select("id")
      .where({ id: comment.id })
      .first();

    assert.ok(preservedPost, "Post should survive the rollback");
    assert.ok(preservedComment, "Comment should survive the rollback");
  } finally {
    try {
      await pool.query(
        `DROP TRIGGER IF EXISTS ${triggerName} ON public.comment`,
      );
      await pool.query(
        `DROP FUNCTION IF EXISTS public.${functionName}()`,
      );
    } finally {
      await pool.end();
    }

    if (comment) {
      await db.orm.public.Comment.where({ id: comment.id }).delete();
    }

    if (post) {
      await db.orm.public.Post.where({ id: post.id }).delete();
    }

    if (audio) {
      await db.orm.public.Audio.where({ id: audio.id }).delete();
    }

    await db.orm.public.User.where({ id: user.id }).delete();
  }
});
