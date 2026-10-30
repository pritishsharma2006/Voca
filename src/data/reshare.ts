
import { db } from "../prisma/db.js";

export async function createReshare(
    userId: number,
    postId: number
) {
    const post = await db.orm.public.Post
        .select("id", "status", "visibility")
        .where({ id: postId })
        .first();

    if (!post) {
        throw new Error("POST_NOT_FOUND");
    }

    if (post.status !== "published" || post.visibility !== "public") {
        throw new Error("POST_NOT_AVAILABLE");
    }

    return await db.orm.public.Reshare.create({
        userId,
        postId,
    });
}

export async function getReshareById(id: number) {
    return await db.orm.public.Reshare
        .select("id", "userId", "postId")
        .where({ id })
        .first();
}

export async function deleteReshare(
    id: number,
    userId: number
) {
    return await db.orm.public.Reshare
        .where({ id, userId })
        .delete();
}