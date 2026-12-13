import { db } from "../prisma/db.js";
import { pgPool } from "../config/postgres.js";

export async function createAudio(
  input: {
    audioRef?: string | null;
    cloudinaryPublicId?: string | null;
    storageProvider: "cloudinary" | "r2";
    storageKey?: string | null;
    length: number;
    userId: number;
  }
) {
  return await db.orm.public.Audio.create({
    audioRef: input.audioRef ?? null,
    cloudinaryPublicId: input.cloudinaryPublicId ?? null,
    storageProvider: input.storageProvider,
    storageKey: input.storageKey ?? null,
    length: input.length,
    userId: input.userId,
  });
}

export async function getAudioById(id: number) {
  return await db.orm.public.Audio
    .select(
      "id",
      "audioRef",
      "cloudinaryPublicId",
      "storageProvider",
      "storageKey",
      "length",
      "userId"
    )
    .where({ id })
    .first();
}

export async function getPublicAudioById(id: number) {
  const result = await pgPool.query<{
    id: number;
    audioRef: string | null;
    storageProvider: string;
    storageKey: string | null;
    length: number;
  }>(
    `SELECT
        a.id,
        a."audioRef",
        a."storageProvider",
        a."storageKey",
        a.length
     FROM public.audio AS a
     INNER JOIN public.post AS p
        ON p."audioId" = a.id
     WHERE a.id = $1
       AND p.status = 'published'
       AND p.visibility = 'public'`,
    [id]
  );

  return result.rows[0] ?? null;
}

export async function getDraftAudios(userId: number) {
  const result = await pgPool.query<{
    id: number;
    audioRef: string | null;
    length: number;
  }>(
    `SELECT a.id, a."audioRef", a.length
     FROM public.audio AS a
     WHERE a."userId" = $1
       AND NOT EXISTS (
           SELECT 1
           FROM public.post AS p
           WHERE p."audioId" = a.id
       )`,
    [userId]
  );

  return result.rows;
}

export async function isAudioAttachedToPost(audioId: number) {
  const post = await db.orm.public.Post
    .select("id")
    .where({ audioId })
    .first();

  return post !== null;
}

export async function getAudioOwnerById(audioId: number) {
  return await db.orm.public.Audio
    .select("userId")
    .where({ id: audioId })
    .first();
}

export async function updateAudio(
  id: number,
  audioRef: string,
  length: number
) {
  return await db.orm.public.Audio
    .where({ id })
    .update({ audioRef, length });
}

export async function enqueueAudioDeletion(
  id: number,
  userId: number
) {
  const client = await pgPool.connect(); // browse a connection from the pool

  try {
    await client.query("BEGIN"); // starts db transaction

    const result = await client.query(
      `SELECT id, "storageProvider", "storageKey", "cloudinaryPublicId"
       FROM public."audio"
       WHERE id = $1 AND "userId" = $2
       FOR UPDATE`, // row level locking
      [id, userId]
    );

    const audio = result.rows[0];

    if (!audio) {
      await client.query("ROLLBACK");
      return { status: "NOT_FOUND" as const };
    }

    const attachedPost = await client.query(
      `SELECT id
       FROM public."post"
       WHERE "audioId" = $1
       LIMIT 1`,
      [id]
    );

    if (attachedPost.rows.length > 0) {
      await client.query("ROLLBACK");
      return { status: "ATTACHED" as const };
    }

    if (
      (audio.storageProvider !== "r2" &&
        audio.storageProvider !== "cloudinary") ||
      (audio.storageProvider === "r2" &&
        !audio.storageKey) ||
      (audio.storageProvider === "cloudinary" &&
        !audio.cloudinaryPublicId)
    ) {
      await client.query("ROLLBACK");
      return { status: "INVALID_STORAGE_REFERENCE" as const };
    }

    // creates a persistent deletion job in PostgreSQL.
    await client.query(
      `INSERT INTO public."storageDeletionJob"
       ("storageProvider", "storageKey", "cloudinaryPublicId")
       VALUES ($1, $2, $3)`,
      [
        audio.storageProvider,
        audio.storageKey,
        audio.cloudinaryPublicId
      ]
    );

    // Delete the audio record
    const deletion = await client.query(
      `DELETE FROM public."audio"
       WHERE id = $1 AND "userId" = $2`,
      [id, userId]
    );

    if (deletion.rowCount !== 1) {
      throw new Error("Audio deletion failed");
    }

    await client.query("COMMIT");

    return { status: "QUEUED" as const };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release(); // return connection to the pool
  }
}