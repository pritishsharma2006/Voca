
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
