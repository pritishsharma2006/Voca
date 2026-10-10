import { db } from "../prisma/db.js";

export async function createAudio(
    audioRef: string,
    length: number
) {
    return await db.orm.public.Audio.create({
        audioRef,
        length
    });
}

export async function getAudioById(id: number) {
    return await db.orm.public.Audio
        .select(
            "id",
            "audioRef",
            "length"
        )
        .where({ id })
        .first();
}

export async function updateAudio(
    id: number,
    audioRef: string,
    length: number
) {
    return await db.orm.public.Audio
        .where({ id })
        .update({
            audioRef,
            length
        });
}

export async function deleteAudio(id: number) {
    return await db.orm.public.Audio
        .where({ id })
        .delete();
}

export async function getAudioOwnerById(audioId: number) {
    return await db.orm.public.Post
        .select("userId")
        .where({ audioId })
        .first();
}