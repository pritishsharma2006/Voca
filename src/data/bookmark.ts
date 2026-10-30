
import { db } from "../prisma/db.js";

export async function createBookmark(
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

    return await db.orm.public.Bookmark.create({
        userId,
        postId
    });
}

export async function getBookmarkById(id: number) {
    return await db.orm.public.Bookmark
        .select(
            "id",
            "userId",
            "postId"
        )
        .where({ id })
        .first();
}

export async function deleteBookmark(
    id: number,
    userId: number
) {
    return await db.orm.public.Bookmark
        .where({ id, userId })
        .delete();
}