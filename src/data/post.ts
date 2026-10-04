// src/data/post.ts

import { db } from "../prisma/db.js";

export async function createPost(
    userId: number,
    audioId: number,
    status: string,
    visibility: string
) {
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
    status: string
) {
    return await db.orm.public.Post
        .where({ id })
        .update({
            status
        });
}

export async function deletePost(id: number) {
    return await db.orm.public.Post
        .where({ id })
        .delete();
}