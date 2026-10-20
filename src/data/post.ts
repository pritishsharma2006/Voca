// src/data/post.ts

import { db } from "../prisma/db.js";
import { getAudioById } from "./audio.js";

export async function createPost(
    userId: number,
    audioId: number,
    status: string,
    visibility: string
) {
    const audio = await getAudioById(audioId);

    if (!audio) {
        throw new Error("AUDIO_NOT_FOUND");
    }

    if (audio.userId !== userId) {
        throw new Error("AUDIO_FORBIDDEN");
    }

    return await db.orm.public.Post.create({
        userId,
        audioId,
        status,
        visibility
    });
}

export async function getPostById(id: number) {
    return await db.orm.public.Post
        .select(
            "id",
            "userId",
            "audioId",
            "status",
            "visibility"
        )
        .where({
            id,
            status: "published",
            visibility: "public"
        })
        .first();
}

export async function getPostByIdForOwnershipCheck(id: number) {
    return await db.orm.public.Post
        .select("id", "userId")
        .where({ id })
        .first();
}

export async function getPosts(limit: number, offset: number) {
    const rows = await db.orm.public.Post
        .select(
            "id",
            "userId",
            "audioId",
            "status",
            "visibility"
        )
        .where({
            status: "published",
            visibility: "public"
        })
        .limit(limit + 1)
        .offset(offset)
        .orderBy((p) => p.createdAt.desc())
        .all();

    const hasMore = rows.length > limit;

    return {
        posts: rows.slice(0, limit),
        hasMore
    };
}

export async function updatePost(
    id: number,
    userId: number,
    status: string
) {
    return await db.orm.public.Post
        .where({ id, userId })
        .update({ status });
}

export async function deletePost(
    id: number,
    userId: number
) {
    return await db.orm.public.Post
        .where({ id, userId })
        .delete();
}