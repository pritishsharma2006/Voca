
import { db } from "../prisma/db.js";

export async function createAudio(
  audioRef: string,
  cloudinaryPublicId: string,
  length: number,
  userId: number
) {
  return await db.orm.public.Audio.create({
    audioRef,
    cloudinaryPublicId,
    length,
    userId,
  });
}

export async function getAudioById(id: number) {
  return await db.orm.public.Audio
    .select("id", "audioRef", "cloudinaryPublicId", "length", "userId")
    .where({ id })
    .first();
}

export async function getPublicAudioById(id: number) {
  const post = await db.orm.public.Post
    .select("id")
    .where({
      audioId: id,
      status: "published",
      visibility: "public",
    })
    .first();

  if (!post) {
    return null;
  }

  return await db.orm.public.Audio
    .select("id", "audioRef", "length")
    .where({ id })
    .first();
}

export async function getDraftAudios(userId: number) {
  const audios = await db.orm.public.Audio
    .select("id", "audioRef", "length")
    .where({ userId })
    .all();

  const drafts = await Promise.all(
    audios.map(async (audio) => {
      const post = await db.orm.public.Post
        .select("id")
        .where({ audioId: audio.id })
        .first();

      return post ? null : audio;
    })
  );

  return drafts.filter((audio) => audio !== null);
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

export async function deleteAudio(id: number) {
  return await db.orm.public.Audio
    .where({ id })
    .delete();
}
